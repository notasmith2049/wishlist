#!/usr/bin/env node
/**
 * Builds the Mothership HQ development dashboard from three sources:
 *
 *   1. GitHub API — issues, pull requests, Actions runs and their jobs;
 *   2. Actions logs — what each Claude Code run cost;
 *   3. the agent database (sqlite) — messages, tokens, tools.
 *
 * The output is static HTML. No model is called: every number is computed
 * here, so the same input always renders the same page.
 *
 * Data never enters the repository: the cache lives in ~/.cache/mothership-stats,
 * the rendered files in stats-build/ (gitignored).
 *
 * Examples:
 *   node scripts/stats/build.mjs --db ~/.hermes/state.db
 *   node scripts/stats/build.mjs --db ./state.db --out stats-build --refresh
 *
 * Needs Node 22+ (node:sqlite) and gh logged in to the repository.
 */

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);

const HERE = dirname(fileURLToPath(import.meta.url));
const PRICES = JSON.parse(readFileSync(join(HERE, "prices.json"), "utf8"));
const CLAUDE_WORKFLOWS = ["Claude implements issue", "Claude code review", "pr-claude-fixes"];

// ---------------------------------------------------------------- arguments

function parseArgs(argv) {
  const args = {
    db: process.env.MOTHERSHIP_STATE_DB || "",
    out: "stats-build",
    cache: join(homedir(), ".cache", "mothership-stats"),
    repo: "",
    since: "2026-11-23",
    refresh: false,
    "no-github": false,
    "no-costs": false,
    "max-logs": 0,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i].replace(/^--/, "");
    if (key === "refresh" || key === "no-github" || key === "no-costs") {
      args[key] = true;
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined) throw new Error(`--${key} needs a value`);
    args[key] = value;
    i += 1;
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const log = (...parts) => console.log(...parts);

// ---------------------------------------------------------------- utilities

const readJson = (path, fallback) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return fallback;
  }
};

const writeJson = (path, value) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 1)}\n`);
};

function gh(ghArgs, { allowFail = false } = {}) {
  try {
    return execFileSync("gh", ghArgs, {
      encoding: "utf8",
      maxBuffer: 1024 * 1024 * 512,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    if (allowFail) return "";
    throw new Error(`gh ${ghArgs.slice(0, 3).join(" ")} failed: ${error.stderr || error.message}`);
  }
}

/**
 * All pages of an endpoint, flattened into one array.
 * Some GitHub endpoints return an object with a list field instead of an array
 * (`{total_count, workflow_runs}` for runs, `{total_count, jobs}` for jobs).
 */
function ghPaginated(path, key) {
  const pages = JSON.parse(gh(["api", "--paginate", "--slurp", path]));
  const items = pages.flatMap((page) => (key ? (page[key] ?? []) : Array.isArray(page) ? page : []));
  if (!items.length && pages.length) {
    throw new Error(`empty response from ${path}: expected a list${key ? ` in ${key}` : ""}`);
  }
  return items;
}

/**
 * The origin URL is usually enough — it needs neither gh nor a login.
 * `gh repo view` stays as the fallback: in a bare shell without a TTY it
 * sometimes returns nothing, which used to kill the build for no reason.
 */
function detectRepo() {
  if (args.repo) return args.repo;
  const remote = execFileSync("git", ["remote", "get-url", "origin"], {
    encoding: "utf8",
    cwd: HERE,
  }).trim();
  const match = remote.match(/github\.com[:/]([^/]+)\/(.+?)(?:\.git)?$/);
  if (match) return `${match[1]}/${match[2]}`;

  const viaGh = gh(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"], {
    allowFail: true,
  }).trim();
  if (viaGh) return viaGh;
  throw new Error("could not detect the repository: pass --repo owner/name");
}

/**
 * `gh auth status` пишет в stderr и возвращает 1, если логина нет: без этой
 * проверки таймер падал бы на первом же запросе с невнятной ошибкой.
 */
function assertGhAuth() {
  if (gh(["auth", "status"], { allowFail: true })) return;
  throw new Error(
    "gh is not authenticated in this environment: set GH_TOKEN, or point GH_CONFIG_DIR at a logged-in config",
  );
}

const REPO = args["no-github"] ? "" : (assertGhAuth(), detectRepo());

// ---------------------------------------------------------------- GitHub

function loadRuns() {
  const cachePath = join(args.cache, "runs.json");
  const cached = readJson(cachePath, { runs: [], fetchedAt: "" });
  if (args["no-github"]) return cached.runs;

  const fresh = ghPaginated(`repos/${REPO}/actions/runs?per_page=100`, "workflow_runs");
  const byId = new Map(cached.runs.map((run) => [run.id, run]));
  for (const run of fresh) {
    byId.set(run.id, {
      id: run.id,
      name: run.name,
      event: run.event,
      conclusion: run.conclusion,
      created_at: run.created_at,
      head_sha: run.head_sha,
      attempt: run.run_attempt,
    });
  }
  const runs = [...byId.values()].sort((a, b) => a.created_at.localeCompare(b.created_at));
  writeJson(cachePath, { fetchedAt: new Date().toISOString(), runs });
  log(`Actions runs: ${runs.length} (${fresh.length} from the API)`);
  return runs;
}

function loadJobs(run) {
  const path = join(args.cache, "jobs", `${run.id}.json`);
  if (existsSync(path) && !args.refresh) return readJson(path, []);
  const jobs = ghPaginated(`repos/${REPO}/actions/runs/${run.id}/jobs?per_page=100`, "jobs").map((job) => ({
    id: job.id,
    name: job.name,
    conclusion: job.conclusion,
    started_at: job.started_at,
    completed_at: job.completed_at,
  }));
  writeJson(path, jobs);
  return jobs;
}

// ---------------------------------------------------------------- Claude cost

function claudeKindFor(job, run) {
  if (job.name === "implement") return "implement";
  if (job.name === "review") return "review";
  if (job.name === "fix") return "fix";
  return run.name === "pr-claude-fixes" ? "fix" : null;
}

/**
 * GitHub sometimes refuses under load: 58 requests in a row have hit it.
 * An empty response is not cached — otherwise that run's cost is lost for good.
 */
function fetchJobLog(jobId) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const text = gh(["api", `repos/${REPO}/actions/jobs/${jobId}/logs`], { allowFail: true });
    if (text && text.includes("total_cost_usd")) return text;
    if (attempt === 0) execFileSync("sleep", ["1"]);
  }
  return "";
}

const MODEL_PATTERN = /claude-(?:opus|sonnet|haiku)-[\w.-]+/g;

function parseLog(logText) {
  const num = (pattern) => {
    const match = logText.match(pattern);
    return match ? Number(match[1]) : null;
  };
  const item =
    logText.match(/implementing GitHub issue #(\d+)/) || logText.match(/PR NUMBER: (\d+)/);
  return {
    models: [...new Set(logText.match(MODEL_PATTERN) || [])],
    cost: num(/"total_cost_usd":\s*([0-9.]+)/),
    turns: num(/"num_turns":\s*(\d+)/),
    duration_ms: num(/"duration_ms":\s*(\d+)/),
    item: item ? Number(item[1]) : null,
  };
}

function loadClaudeCosts(jobsByRun) {
  const cachePath = join(args.cache, "claude-costs.json");
  const records = readJson(cachePath, []);
  const known = new Set(records.map((record) => `${record.run_id}:${record.job_id}`));
  let downloaded = 0;
  let failed = 0;

  for (const [runId, meta] of jobsByRun) {
    if (!CLAUDE_WORKFLOWS.includes(meta.run.name)) continue;
    for (const job of meta.jobs) {
      const kind = claudeKindFor(job, meta.run);
      if (!kind || job.conclusion !== "success") continue;
      const key = `${runId}:${job.id}`;
      const cached = records.find((record) => `${record.run_id}:${record.job_id}` === key);
      // A model id ending in a bare number was cut short by the old pattern
      // (sonnet-5-5 came out as sonnet-5), so treat it as a cache miss.
      const staleModels =
        Array.isArray(cached?.models) &&
        cached.models.some((m) => /^claude-(opus|sonnet|haiku)-\d+$/.test(m));
      if (cached && Array.isArray(cached.models) && !staleModels) continue;
      if (args["no-costs"]) continue;
      if (args["max-logs"] && downloaded >= Number(args["max-logs"])) continue;

      const text = fetchJobLog(job.id);
      if (!text) {
        failed += 1;
        continue;
      }
      const parsed = parseLog(text);
      const record = {
        models: parsed.models,
        run_id: Number(runId),
        job_id: job.id,
        job: kind,
        workflow: meta.run.name,
        started_at: job.started_at,
        cost: parsed.cost,
        turns: parsed.turns,
        duration_ms: parsed.duration_ms,
        item: parsed.item,
      };
      const at = records.findIndex((row) => `${row.run_id}:${row.job_id}` === key);
      if (at >= 0) records[at] = record;
      else records.push(record);
      known.add(key);
      downloaded += 1;
      if (downloaded % 10 === 0) log(`  logs downloaded: ${downloaded}`);
    }
  }

  const withCost = records.filter((record) => typeof record.cost === "number");
  writeJson(cachePath, records);
  if (failed) log(`  logs refused: ${failed} (not cached, retrying on the next run)`);
  log(`Claude cost: ${withCost.length} runs, ${downloaded} new logs`);
  return withCost;
}

// ---------------------------------------------------------------- agent (sqlite)

function openDb(path) {
  if (!path || !existsSync(path)) {
    throw new Error(
      "no agent database: pass --db /path/to/state.db (or MOTHERSHIP_STATE_DB)",
    );
  }
  try {
    const { DatabaseSync } = require("node:sqlite");
    return new DatabaseSync(path, { readOnly: true });
  } catch {
    throw new Error("Node 22+ with node:sqlite is required");
  }
}

function loadAgent(dbPath, since) {
  const db = openDb(dbPath);
  const sinceTs = Date.parse(`${since}T00:00:00Z`) / 1000;
  const sessions = db
    .prepare("select * from sessions where started_at >= ? order by started_at")
    .all(sinceTs);
  const ids = sessions.map((session) => session.id);
  if (!ids.length) return null;

  const marks = ids.map(() => "?").join(",");
  const roles = Object.fromEntries(
    db
      .prepare(`select role, count(*) as n from messages where session_id in (${marks}) group by role`)
      .all(...ids)
      .map((row) => [row.role, row.n]),
  );
  const injected = db
    .prepare(
      `select count(*) as n from messages where session_id in (${marks}) and role = 'user'
       and (content like '[IMPORTANT: Background%' or content like '[OUT-OF-BAND%')`,
    )
    .get(...ids).n;
  const toolNames = Object.fromEntries(
    db
      .prepare(
        `select tool_name, count(*) as n from messages
         where session_id in (${marks}) and role = 'tool' and tool_name is not null
         group by tool_name order by n desc`,
      )
      .all(...ids)
      .map((row) => [row.tool_name, row.n]),
  );
  const usage = db
    .prepare(`select * from session_model_usage where session_id in (${marks})`)
    .all(...ids);

  const perDay = {};
  for (const session of sessions) {
    const iso = new Date(session.started_at * 1000).toISOString().slice(0, 10);
    const day = `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;
    perDay[day] = (perDay[day] || 0) + 1;
  }

  const kindFor = (model) => {
    const rule = PRICES.models.find((candidate) => model.includes(candidate.match));
    return rule ? rule.kind : PRICES.fallbackKind;
  };
  const costOf = (set) =>
    usage.reduce((total, row) => {
      const price = PRICES.sets[set][kindFor(row.model)];
      return (
        total +
        ((row.input_tokens || 0) * price.input +
          (row.output_tokens || 0) * price.output +
          (row.cache_read_tokens || 0) * price.cacheRead) /
          1e6
      );
    }, 0);

  const perModel = new Map();
  for (const row of usage) {
    const total = (row.input_tokens || 0) + (row.output_tokens || 0) + (row.cache_read_tokens || 0);
    perModel.set(row.model, (perModel.get(row.model) || 0) + total);
  }

  const tokens = usage.reduce(
    (acc, row) => ({
      input: acc.input + (row.input_tokens || 0),
      output: acc.output + (row.output_tokens || 0),
      cacheRead: acc.cacheRead + (row.cache_read_tokens || 0),
      cacheWrite: acc.cacheWrite + (row.cache_write_tokens || 0),
      apiCalls: acc.apiCalls + (row.api_call_count || 0),
    }),
    { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, apiCalls: 0 },
  );

  return {
    sessions: sessions.length,
    firstDay: new Date(sessions[0].started_at * 1000).toISOString().slice(0, 10),
    lastDay: new Date(sessions[sessions.length - 1].started_at * 1000).toISOString().slice(0, 10),
    roles,
    injected,
    toolNames,
    perDay,
    tokens,
    cost: { budget: costOf("budget"), list: costOf("list") },
    models: [...perModel.entries()].sort((a, b) => b[1] - a[1]).map(([model]) => model),
  };
}

// ---------------------------------------------------------------- metrics

const toDate = (value) => (value ? new Date(value) : null);
const median = (values) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const sum = (values) => values.reduce((a, b) => a + b, 0);

/**
 * The pull request list carries no diff size: additions, deletions and changed_files
 * come only from the pull request card. Fetched one by one and cached — a merged
 * pull request's diff no longer changes.
 */
function loadPullDetails() {
  const list = ghPaginated(`repos/${REPO}/pulls?state=all&per_page=100`);
  return list.map((pull) => {
    const path = join(args.cache, "pulls", `${pull.number}.json`);
    let detail = args.refresh ? null : readJson(path, null);
    if (!detail) {
      detail = JSON.parse(gh(["api", `repos/${REPO}/pulls/${pull.number}`]));
      writeJson(path, detail);
    }
    return { ...pull, ...detail };
  });
}

function loadGitHub() {
  if (args["no-github"]) return null;
  const issues = ghPaginated(`repos/${REPO}/issues?state=all&per_page=100`).filter(
    (issue) => !issue.pull_request,
  );
  const pulls = loadPullDetails();
  const merged = pulls.filter((pull) => pull.merged_at);

  const commits = (() => {
    try {
      return Number(
        execFileSync("git", ["rev-list", "--no-merges", "--count", "HEAD"], {
          encoding: "utf8",
          cwd: HERE,
        }).trim(),
      );
    } catch {
      return null;
    }
  })();

  const byIssue = new Map();
  for (const pull of merged) {
    const match = (pull.head && pull.head.ref || "").match(/^claude\/issue-(\d+)$/);
    if (match) byIssue.set(Number(match[1]), pull);
  }
  const issueToMerge = issues
    .filter((issue) => byIssue.has(issue.number))
    .map(
      (issue) =>
        (toDate(byIssue.get(issue.number).merged_at) - toDate(issue.created_at)) / 3600000,
    );

  return {
    repo: REPO,
    issues: {
      total: issues.length,
      closed: issues.filter((issue) => issue.state === "closed").length,
      byLabel: issues.reduce((acc, issue) => {
        for (const label of issue.labels) acc[label.name] = (acc[label.name] || 0) + 1;
        return acc;
      }, {}),
    },
    pulls: {
      total: pulls.length,
      merged: merged.length,
      additions: sum(merged.map((pull) => pull.additions)),
      deletions: sum(merged.map((pull) => pull.deletions)),
      medianAdditions: median(merged.map((pull) => pull.additions)),
      medianDeletions: median(merged.map((pull) => pull.deletions)),
      medianFiles: median(merged.map((pull) => pull.changed_files ?? pull.changedFiles ?? 0)),
      medianMinutes: median(
        merged.map((pull) => (toDate(pull.merged_at) - toDate(pull.created_at)) / 60000),
      ),
      issueToMergeHours: median(issueToMerge),
      issueToMergeMaxHours: issueToMerge.length ? Math.max(...issueToMerge) : 0,
      issueTitles: Object.fromEntries(issues.map((issue) => [issue.number, issue.title])),
    },
    commits,
  };
}

function loadActions(jobsByRun, totalRuns) {
  const minutesByWorkflow = {};
  const minutesByJob = {};
  const runsByWorkflow = {};
  const weekly = {};
  for (const meta of jobsByRun.values()) {
    const run = meta.run;
    runsByWorkflow[run.name] = (runsByWorkflow[run.name] || 0) + 1;
    const week = isoWeek(toDate(run.created_at));
    for (const job of meta.jobs) {
      if (!job.started_at || !job.completed_at) continue;
      const minutes = (toDate(job.completed_at) - toDate(job.started_at)) / 60000;
      minutesByWorkflow[run.name] = (minutesByWorkflow[run.name] || 0) + minutes;
      minutesByJob[job.name] = (minutesByJob[job.name] || 0) + minutes;
      weekly[week] = (weekly[week] || 0) + minutes;
    }
  }
  return {
    runs: jobsByRun.size,
    totalRuns,
    minutesByWorkflow,
    minutesByJob,
    minutesTotal: sum(Object.values(minutesByWorkflow)),
    runsByWorkflow,
    weekly,
  };
}

function isoWeek(date) {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNumber = day.getUTCDay() || 7;
  day.setUTCDate(day.getUTCDate() + 4 - dayNumber);
  const yearStart = new Date(Date.UTC(day.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((day - yearStart) / 86400000 + 1) / 7);
  return `${day.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

// ---------------------------------------------------------------- rendering

const esc = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "23.11" -> "Nov 23": the page is English, so chart labels follow. */
const dayLabel = (key) => {
  const [day, month] = key.split(".");
  return `${MONTHS[Number(month) - 1]} ${Number(day)}`;
};
const relabel = (data) =>
  Object.fromEntries(Object.entries(data).map(([key, value]) => [dayLabel(key), value]));

const fmt = (value) => (value == null ? "—" : Math.round(value).toLocaleString("en-US"));
const money = (value) => (value == null ? "—" : `$${value.toFixed(2)}`);
const hours = (minutes) =>
  minutes / 60 >= 10 ? `${Math.round(minutes / 60)} h` : `${(minutes / 60).toFixed(1)} h`;
const duration = (value) =>
  value < 1 ? `${Math.round(value * 60)} min` : `${value.toFixed(1)} h`;

function bar(label, value, max, suffix, tone = "t-a") {
  const width = max > 0 ? Math.max(2, Math.round((100 * value) / max)) : 0;
  return `<div class="row"><div class="lbl">${esc(label)}</div>
    <div class="track"><div class="fill ${tone}" style="width:${width}%"></div></div>
    <div class="val">${suffix === "$" ? money(value) : `${Math.round(value)}${suffix}`}</div></div>`;
}

function columns(data, toneClass, format) {
  const entries = Object.entries(data);
  if (!entries.length) return "";
  const max = Math.max(...entries.map(([, value]) => value));
  return entries
    .map(
      ([label, value]) =>
        `<div class="wk"><div class="wbar ${toneClass}" style="height:${Math.max(5, Math.round((100 * value) / max))}%"></div>
         <div class="wlab">${esc(label)}</div><div class="wval">${format(value)}</div></div>`,
    )
    .join("");
}

function render(model) {
  const { ghData, actions, claude, agent, meta } = model;
  const claudeTotal = sum(claude.map((record) => record.cost));
  const byKind = { implement: [], review: [], fix: [] };
  for (const record of claude) (byKind[record.job] ||= []).push(record);
  const perItem = {};
  for (const record of byKind.implement) {
    if (record.item) perItem[record.item] = (perItem[record.item] || 0) + record.cost;
  }
  const perItemAll = {};
  for (const record of byKind.implement) {
    if (record.item) perItemAll[record.item] = (perItemAll[record.item] || 0) + 1;
  }
  const retried = Object.entries(perItemAll).filter(([, count]) => count > 1).map(([n]) => Number(n));
  const retryCost = sum(retried.map((n) => perItem[n] || 0));
  const perDay = {};
  for (const record of claude) {
    const day = record.started_at ? record.started_at.slice(5, 10).split("-").reverse().join(".") : "?";
    perDay[day] = (perDay[day] || 0) + record.cost;
  }
  const topItems = Object.entries(perItem)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);
  const titles = ghData ? ghData.pulls.issueTitles : {};
  const claudeModels = {};
  for (const record of claude) {
    for (const model of record.models || []) claudeModels[model] = (claudeModels[model] || 0) + 1;
  }
  const claudeModelsSorted = Object.entries(claudeModels).sort((a, b) => b[1] - a[1]);
  const shortModel = (model) => model.replace(/^claude-/, "");
  const claudeModelLabel = claudeModelsSorted.map(([model]) => shortModel(model)).join(" · ") || "—";
  const agentModelLabel = agent && agent.models.length ? agent.models[0] : "—";
  const agentOtherModels = agent ? agent.models.slice(1) : [];

  const agentLow = agent ? agent.cost.budget : 0;
  const agentHigh = agent ? agent.cost.list : 0;
  const totalLow = claudeTotal + agentLow;
  const totalHigh = claudeTotal + agentHigh;
  const maxKind = Math.max(...Object.values(byKind).map((list) => sum(list.map((r) => r.cost))), 0.01);
  const kindBars = [
    ["Implementation", byKind.implement, "bg-impl"],
    ["Code review", byKind.review, "bg-rev"],
    ["Auto-fixes", byKind.fix, "bg-fix"],
  ]
    .map(([label, list, tone]) => bar(label, sum(list.map((r) => r.cost)), maxKind, "$", tone))
    .join("");

  const jobBars = Object.entries(actions.minutesByJob)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([label, value]) => bar(label, value, Math.max(...Object.values(actions.minutesByJob)), " min"))
    .join("");
  const workflowNames = {
    CI: "Tests and checks",
    "Claude implements issue": "Implementation",
    "Claude code review": "Code review",
    "pr-claude-fixes": "Review fixes",
  };
  const wfBars = Object.entries(actions.minutesByWorkflow)
    .filter(([, value]) => value >= 1)
    .sort((a, b) => b[1] - a[1])
    .map(([label, value]) => bar(workflowNames[label] || label, value, actions.minutesTotal, " min"))
    .join("");
  const toolBars = agent
    ? Object.entries(agent.toolNames)
        .slice(0, 6)
        .map(([label, value], index) =>
          bar(label, value, Math.max(...Object.values(agent.toolNames)), "", index % 2 ? "t-q" : "t-p"),
        )
        .join("")
    : "";
  const conversationBars = agent
    ? bar("My replies", agent.roles.assistant || 0, sum(Object.values(agent.roles)), "")
      + bar("Tool results", agent.roles.tool || 0, sum(Object.values(agent.roles)), "")
      + bar("Your messages", (agent.roles.user || 0) - agent.injected, sum(Object.values(agent.roles)), "")
      + bar("Gateway notices", agent.injected, sum(Object.values(agent.roles)), "", "t-b")
    : "";

  const topItemLines = topItems
    .map(
      ([number, cost]) =>
        `<div class="line wrap"><span class="k">#${number} ${esc(titles[number] || "")}</span><span class="v">${money(cost)}</span></div>`,
    )
    .join("");

  const covered = `${claude.length} runs`;
  const flow = ghData
    ? `
    <div class="line"><span class="k">PR open → merge</span><span class="v">${ghData.pulls.medianMinutes.toFixed(0)} min (median)</span></div>
    <div class="line"><span class="k">Issue → merged PR</span><span class="v">${duration(ghData.pulls.issueToMergeHours)} · max ${duration(ghData.pulls.issueToMergeMaxHours)}</span></div>
    <div class="line"><span class="k">PR size</span><span class="v">+${fmt(ghData.pulls.medianAdditions)} / −${fmt(ghData.pulls.medianDeletions)}, ${fmt(ghData.pulls.medianFiles)} files</span></div>`
    : "";

  return `<!doctype html><html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(meta.title)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;background:#f6f6f7;color:#111214;
    font:13px/1.45 ui-sans-serif,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
    -webkit-font-smoothing:antialiased}
  .wrap{max-width:1180px;margin:0 auto;padding:20px 20px 28px}
  header{display:flex;align-items:baseline;justify-content:space-between;gap:16px;margin:2px 0 14px}
  h1{font-size:17px;font-weight:600;margin:0;letter-spacing:-.01em}
  .sub{color:#6b6f76;font-size:12px}
  .pill{border:1px solid #e3e4e6;background:#fff;border-radius:999px;padding:3px 9px;font-size:11px;color:#6b6f76}
  .cols{display:grid;grid-template-columns:1fr 1fr;gap:14px;align-items:start}
  .col-head{display:flex;align-items:center;gap:8px;margin:0 0 8px 2px}
  .col-head .dot{width:8px;height:8px;border-radius:50%}
  .gh .dot{background:#2f6feb} .ag .dot{background:#8a5cf6} .co .dot{background:#1f9d63}
  .col-head b{font-size:13px;font-weight:600}
  .col-head span{color:#8b8f96;font-size:11px}
  .card{background:#fff;border:1px solid #e6e7e9;border-radius:10px;padding:12px 13px;margin-bottom:10px}
  .card h2{font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:#8b8f96;margin:0 0 9px}
  .kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
  .kpi{background:#fff;border:1px solid #e6e7e9;border-radius:10px;padding:9px 10px}
  .kpi .n{font-size:19px;font-weight:600;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
  .kpi .t{font-size:10.5px;color:#8b8f96;margin-top:1px;line-height:1.25}
  .row{display:grid;grid-template-columns:152px 1fr 60px;align-items:center;gap:8px;margin:5px 0}
  .lbl{font-size:11.5px;color:#4a4e55;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .track{height:6px;background:#f0f1f2;border-radius:3px;overflow:hidden}
  .fill{height:100%;border-radius:3px}
  .t-a{background:#2f6feb} .t-b{background:#6f9bf0}
  .t-p{background:#8a5cf6} .t-q{background:#b79bf7}
  .bg-impl{background:#1f9d63} .bg-rev{background:#5fc394} .bg-fix{background:#a9dfc6}
  .val{font-size:11.5px;color:#6b6f76;text-align:right;font-variant-numeric:tabular-nums}
  .charts{display:flex;gap:10px;align-items:flex-end;height:92px;margin-top:4px}
  .wk{flex:1;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;height:100%;gap:3px}
  .wbar{width:100%;background:#dbe6fb;border-radius:3px 3px 0 0;min-height:4px}
  .wbar.d{background:#e6dcfd} .wbar.m{background:#c6ecda}
  .wlab{font-size:9.5px;color:#9aa0a7} .wval{font-size:9.5px;color:#6b6f76;font-variant-numeric:tabular-nums}
  .line{display:flex;justify-content:space-between;gap:10px;padding:4px 0;border-bottom:1px dashed #eef0f2;font-size:12px}
  .line:last-child{border-bottom:0}
  .line.wrap{align-items:baseline}
  .line .k{color:#6b6f76;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .line.wrap .k{white-space:normal;overflow:visible}
  .line .v{font-variant-numeric:tabular-nums;font-weight:500;white-space:nowrap}
  .note{font-size:10.5px;color:#9aa0a7;margin-top:8px;line-height:1.35}
  .cost{margin-bottom:14px}
  .cost-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:10px}
  .cost-grid .card{margin-bottom:0}
  @media (max-width:900px){.cols{grid-template-columns:1fr}.kpis{grid-template-columns:repeat(2,1fr)}}
</style></head><body><div class="wrap">
<header>
  <div><h1>${esc(meta.title)}</h1><div class="sub">${esc(meta.subtitle)}</div></div>
  <div class="pill">built ${esc(meta.builtAt)}</div>
</header>

<div class="cost">
  <div class="col-head"><span class="dot"></span><b>Cost</b><span>claude ${esc(claudeModelLabel)} + hermes ${esc(agentModelLabel)} + runners</span></div>
  <div class="kpis">
    <div class="kpi"><div class="n">$${totalLow.toFixed(0)}–${totalHigh.toFixed(0)}</div><div class="t">total for the project<br>${esc(meta.days)} days</div></div>
    <div class="kpi"><div class="n">${money(claudeTotal)}</div><div class="t">Claude Code · ${esc(shortModel(claudeModelsSorted[0] ? claudeModelsSorted[0][0] : ""))}<br>${covered}</div></div>
    <div class="kpi"><div class="n">${money(agentLow)}–${money(agentHigh)}</div><div class="t">Intake agent · hermes<br>${esc(agentModelLabel)}</div></div>
    <div class="kpi"><div class="n">$0</div><div class="t">runners: ${fmt(actions.minutesTotal)} min<br>within Free quota</div></div>
  </div>

  <div class="cost-grid">
    <div class="card">
      <h2>Where the Claude money went — ${money(claudeTotal)}</h2>
      ${kindBars}
      <div class="line"><span class="k">Models</span><span class="v">${esc(claudeModelsSorted.map(([model, runs]) => `${shortModel(model)} (${runs})`).join(" · ") || "—")}</span></div>
      <div class="note">Median ${money(median(byKind.implement.map((r) => r.cost)))} per implementation run,
      max ${money(Math.max(...byKind.implement.map((r) => r.cost)))}. A review costs
      ${(median(byKind.implement.map((r) => r.cost)) / median(byKind.review.map((r) => r.cost))).toFixed(1)}× less.
      Intake agent: ${money(agentLow)}–${money(agentHigh)}; context caching saved
      ${money((agent ? agent.tokens.cacheRead : 0) * (PRICES.sets.list.flash.input - PRICES.sets.list.flash.cacheRead) / 1e6)}.</div>
    </div>
    <div class="card">
      <h2>Claude cost by day</h2>
      <div class="charts">${columns(relabel(perDay), "m", (value) => `$${value.toFixed(1)}`)}</div>
    </div>
    <div class="card">
      <h2>Most expensive tasks</h2>
      ${topItemLines || '<div class="note">no per-task data</div>'}
      <div class="note">Median ${money(median(Object.values(perItem)))} per task,
      mean ${money(sum(Object.values(perItem)) / Math.max(1, Object.keys(perItem).length))}
      across ${Object.keys(perItem).length} tasks.</div>
    </div>
    <div class="card">
      <h2>Cost of retries</h2>
      <div class="line"><span class="k">tasks that ran twice</span><span class="v">${retried.length}</span></div>
      <div class="line"><span class="k">their cost</span><span class="v">${money(retryCost)}</span></div>
      <div class="line"><span class="k">share of the Claude budget</span><span class="v">${claudeTotal ? Math.round((retryCost / claudeTotal) * 100) : 0}%</span></div>
      ${ghData ? `<div class="line"><span class="k">per closed issue (${ghData.issues.closed})</span><span class="v">${money(claudeTotal / Math.max(1, ghData.issues.closed))}</span></div>
      <div class="line"><span class="k">per merged PR (${ghData.pulls.merged})</span><span class="v">${money(claudeTotal / Math.max(1, ghData.pulls.merged))}</span></div>` : ""}
      <div class="note">Every retry is another full run, paid in full.
      Priced tasks: ${Object.keys(perItem).length}${ghData ? ` of ${ghData.issues.closed} closed` : ""} — the rest closed without an implementation run.</div>
    </div>
  </div>
</div>

<div class="cols">
 <div class="gh">
  <div class="col-head"><span class="dot"></span><b>GitHub</b><span>issues, PR, Actions</span></div>
  <div class="kpis">
    <div class="kpi"><div class="n">${ghData ? ghData.issues.closed : "—"}</div><div class="t">issues closed<br>out of ${ghData ? ghData.issues.total : "—"}</div></div>
    <div class="kpi"><div class="n">${ghData ? ghData.pulls.merged : "—"}</div><div class="t">PRs merged<br>out of ${ghData ? ghData.pulls.total : "—"}</div></div>
    <div class="kpi"><div class="n">${ghData && ghData.commits != null ? ghData.commits : "—"}</div><div class="t">commits<br>without merges</div></div>
    <div class="kpi"><div class="n">${ghData ? `+${(ghData.pulls.additions / 1000).toFixed(1)}k` : "—"}</div><div class="t">lines of code<br>−${ghData ? (ghData.pulls.deletions / 1000).toFixed(1) : "—"}k</div></div>
  </div>
  <div class="card">
    <h2>Actions time — ${hours(actions.minutesTotal)}</h2>
    ${wfBars}
    <div class="note">${fmt(actions.minutesTotal)} runner minutes: ${actions.runs} real runs out of ${actions.totalRuns} (the rest were dropped by gates).</div>
  </div>
  <div class="card"><h2>Where the time went</h2>${jobBars}</div>
  <div class="card"><h2>Rhythm by week</h2><div class="charts">${columns(actions.weekly, "", (value) => Math.round(value))}</div></div>
  <div class="card"><h2>Flow</h2>${flow}</div>
 </div>

 <div class="ag">
  <div class="col-head"><span class="dot"></span><b>Intake agent</b><span>hermes · ${esc(agentModelLabel)} · state.db</span></div>
  <div class="kpis">
    <div class="kpi"><div class="n">${agent ? fmt((agent.roles.user || 0) - agent.injected) : "—"}</div><div class="t">your messages<br>≈ ${agent ? Math.round(((agent.roles.user || 0) - agent.injected) / meta.daysN) : "—"} per day</div></div>
    <div class="kpi"><div class="n">${agent ? fmt(sum(Object.values(agent.roles))) : "—"}</div><div class="t">messages<br>in total</div></div>
    <div class="kpi"><div class="n">${agent ? fmt(sum(Object.values(agent.toolNames))) : "—"}</div><div class="t">tool<br>calls</div></div>
    <div class="kpi"><div class="n">${agent ? agent.sessions : "—"}</div><div class="t">sessions<br>over ${esc(meta.days)} days</div></div>
  </div>
  <div class="card">
    <h2>Conversation breakdown</h2>
    ${conversationBars}
    <div class="note">Gateway notices (${agent ? agent.injected : 0}) are not counted.</div>
  </div>
  <div class="card">
    <h2>Tokens — ${agent ? fmt(agent.tokens.input + agent.tokens.output) : "—"}</h2>
    <div class="line"><span class="k">input</span><span class="v">${agent ? fmt(agent.tokens.input) : "—"}</span></div>
    <div class="line"><span class="k">output</span><span class="v">${agent ? fmt(agent.tokens.output) : "—"}</span></div>
    <div class="line"><span class="k">cache reads</span><span class="v">${agent ? fmt(agent.tokens.cacheRead) : "—"}</span></div>
    <div class="line"><span class="k">cache / input</span><span class="v">${agent && agent.tokens.input ? `${(agent.tokens.cacheRead / agent.tokens.input).toFixed(0)}×` : "—"}</span></div>
    <div class="line"><span class="k">models</span><span class="v">${esc(agentModelLabel)}${agentOtherModels.length ? ` +${agentOtherModels.length}` : ""}</span></div>
    <div class="note">Cache reads cost about 50× less than input — that is what makes long sessions cheap.${agentOtherModels.length ? ` Also used: ${esc(agentOtherModels.join(", "))}.` : ""}</div>
  </div>
  <div class="card"><h2>What I worked with</h2>${toolBars}
    <div class="note">The six most used of ${agent ? Object.keys(agent.toolNames).length : 0} tools.</div></div>
  <div class="card">
    <h2>Activity by day</h2>
    <div class="charts">${agent ? columns(relabel(agent.perDay), "d", (value) => value) : ""}</div>
  </div>
 </div>
</div>
</div></body></html>`;
}

// ---------------------------------------------------------------- assemble

function main() {
  const startedAt = Date.now();
  const runs = loadRuns();
  const jobsByRun = new Map();
  for (const run of runs) {
    if (run.conclusion === "skipped") continue;
    jobsByRun.set(String(run.id), { run, jobs: loadJobs(run) });
  }
  log(`jobs collected: ${[...jobsByRun.values()].reduce((n, meta) => n + meta.jobs.length, 0)}`);

  const claude = loadClaudeCosts(jobsByRun);
  const actions = loadActions(jobsByRun, runs.length);
  const ghData = loadGitHub();
  const agent = loadAgent(args.db, args.since);

  const daysN = Math.max(
    1,
    Math.round((Date.now() - Date.parse(`${args.since}T00:00:00Z`)) / 86400000),
  );
  const builtAt = new Date().toISOString().replace("T", " ").slice(0, 16);

  const html = render({
    ghData,
    actions,
    claude,
    agent,
    meta: {
      title: "Mothership HQ — development",
      subtitle: `${ghData ? ghData.repo : "no GitHub"} · since ${args.since} · human + agent`,
      builtAt: `${builtAt} UTC`,
      days: String(daysN),
      daysN,
    },
  });

  const outDir = resolve(args.out);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "index.html"), html);
  writeJson(join(outDir, "data.json"), { ghData, actions, claude, agent, meta: { builtAt, daysN } });

  log(`done in ${((Date.now() - startedAt) / 1000).toFixed(1)} s → ${join(outDir, "index.html")}`);
  log(`Claude ${money(sum(claude.map((r) => r.cost)))} · agent ${money(agent ? agent.cost.budget : 0)}–${money(agent ? agent.cost.list : 0)}`);
}

main();
