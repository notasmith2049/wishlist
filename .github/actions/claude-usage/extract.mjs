#!/usr/bin/env node
// Records what one Claude Code run cost.
//
// The action leaves its result in a temporary file (`outputs.execution_file`)
// that dies with the runner, so this copies the money-shaped fields into
// `claude-usage/<label>.json` and a job-summary table.
//
// The file is a JSON ARRAY of stream messages (base-action/src/execution-file.ts:
// `writeExecutionFile(messages)` → `JSON.stringify(messages)`), and the cost sits
// in the final `{type: "result"}` message. A single object or a JSONL file is
// accepted too, because the shape has changed between versions before.
//
// Two rules matter more than the parsing:
//   1. it never throws — a measurement step must not be able to fail a build;
//   2. it never copies prompt or message text, only numbers and ids.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const LABEL = process.env.LABEL || "claude";
const EXECUTION_FILE = process.env.EXECUTION_FILE || "";
const WORKSPACE = process.env.GITHUB_WORKSPACE || process.cwd();
const OUT_DIR = join(WORKSPACE, "claude-usage");

const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);
const isObject = (value) => value !== null && typeof value === "object";

/** Array (today), a single object, or one JSON document per line (older). */
function readMessages(path) {
  const raw = readFileSync(path, "utf8").trim();
  if (!raw) return [];

  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
    if (isObject(parsed)) return [parsed];
  } catch {
    // Fall through to JSONL.
  }

  const messages = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) messages.push(...parsed);
      else if (isObject(parsed)) messages.push(parsed);
    } catch {
      // A partially written line is not fatal: the result message is enough.
    }
  }
  return messages;
}

function modelMap(message) {
  return message.modelUsage || message.model_usage || {};
}

function sumModels(message, pick) {
  const values = Object.values(modelMap(message)).map(pick).map(num);
  const known = values.filter((v) => v !== null);
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
}

/** `usage` is the documented shape; the per-model map is the fallback. */
function pickTokens(message) {
  const usage = message.usage || {};
  return {
    input: num(usage.input_tokens) ?? sumModels(message, (m) => m.inputTokens),
    output: num(usage.output_tokens) ?? sumModels(message, (m) => m.outputTokens),
    cacheRead: num(usage.cache_read_input_tokens) ?? sumModels(message, (m) => m.cacheReadInputTokens),
    cacheWrite:
      num(usage.cache_creation_input_tokens) ?? sumModels(message, (m) => m.cacheCreationInputTokens),
  };
}

function pickCost(message) {
  const direct = num(message.total_cost_usd) ?? num(message.totalCostUsd) ?? num(message.cost_usd);
  if (direct !== null) return direct;
  return sumModels(message, (m) => m.costUSD ?? m.cost_usd);
}

/** The result message carries the cost; otherwise the last one with usage. */
function pickResult(messages) {
  const usable = messages.filter(isObject);
  const withCost = usable.filter((message) => pickCost(message) !== null);
  if (withCost.length) return withCost[withCost.length - 1];
  const withUsage = usable.filter(
    (message) =>
      num(message.usage?.input_tokens) !== null || num(message.usage?.output_tokens) !== null,
  );
  if (withUsage.length) return withUsage[withUsage.length - 1];
  return usable.length ? usable[usable.length - 1] : null;
}

const fmt = (value) => (value === null ? "—" : value.toLocaleString("en-US"));

function summaryBlock(record) {
  const head = `### Claude usage (${record.label})\n`;
  if (record.total_cost_usd === null) {
    return `${head}\nUsage not recorded: ${record.note}\n`;
  }
  return [
    head,
    "| metric | value |",
    "| --- | --- |",
    `| Cost | $${record.total_cost_usd.toFixed(2)} |`,
    `| Input tokens | ${fmt(record.input_tokens)} |`,
    `| Output tokens | ${fmt(record.output_tokens)} |`,
    `| Cache read | ${fmt(record.cache_read_tokens)} |`,
    `| Cache write | ${fmt(record.cache_write_tokens)} |`,
    `| Turns | ${fmt(record.num_turns)} |`,
    `| Duration | ${fmt(record.duration_ms)} ms |`,
    "",
  ].join("\n");
}

function main() {
  const record = {
    label: LABEL,
    workflow: process.env.GITHUB_WORKFLOW || null,
    run_id: process.env.GITHUB_RUN_ID || null,
    run_attempt: process.env.GITHUB_RUN_ATTEMPT || null,
    // For issue_comment triggers this is the default-branch commit, not the PR
    // head; run_id is the reliable join key.
    github_sha: process.env.GITHUB_SHA || null,
    item_number: process.env.ITEM_NUMBER || null,
    message_count: null,
    total_cost_usd: null,
    input_tokens: null,
    output_tokens: null,
    cache_read_tokens: null,
    cache_write_tokens: null,
    num_turns: null,
    duration_ms: null,
    is_error: null,
    recorded_at: new Date().toISOString(),
    note: "",
  };

  let messages = [];
  try {
    if (EXECUTION_FILE && existsSync(EXECUTION_FILE)) {
      messages = readMessages(EXECUTION_FILE);
    } else {
      record.note = EXECUTION_FILE
        ? `no file at ${EXECUTION_FILE}.`
        : "the action reported no execution file (it was skipped, or failed before it ran).";
    }
  } catch (error) {
    record.note = `the execution file could not be read (${error.message}).`;
  }

  record.message_count = messages.length;
  const result = pickResult(messages);

  if (result) {
    const tokens = pickTokens(result);
    record.total_cost_usd = pickCost(result);
    record.input_tokens = tokens.input;
    record.output_tokens = tokens.output;
    record.cache_read_tokens = tokens.cacheRead;
    record.cache_write_tokens = tokens.cacheWrite;
    record.num_turns = num(result.num_turns) ?? num(result.numTurns);
    record.duration_ms = num(result.duration_ms) ?? num(result.durationMs);
    record.is_error = typeof result.is_error === "boolean" ? result.is_error : null;
    if (record.total_cost_usd === null && !record.note) {
      record.note = `no cost field in any of ${messages.length} messages.`;
    }
  }

  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(join(OUT_DIR, `${LABEL}.json`), `${JSON.stringify(record, null, 2)}\n`);

  const block = summaryBlock(record);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, block);
  console.log(block);

  if (record.total_cost_usd === null) {
    console.log(`::notice title=Claude usage not recorded::${record.note}`);
  }
}

try {
  main();
} catch (error) {
  // Deliberately swallowed: see rule 1 at the top.
  console.log(`::warning title=Claude usage not recorded::${error.message}`);
}
