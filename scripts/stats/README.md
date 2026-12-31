# Development stats

Builds a static page with what the project cost and what it produced: GitHub
(Actions minutes, issues, pull requests) on the left, the intake agent (messages,
tokens, tools) on the right, and a cost strip on top. Every number is computed
here — no model is called, so the same input always renders the same page.

The page is generated **locally and never committed**. Data lives in two places
only: the API responses in `~/.cache/mothership-stats/` and the finished HTML in
`stats-build/` (gitignored).

## Requirements

- Node 22+ (`node:sqlite` reads the agent database)
- `gh`, logged in to the repository (`gh auth status`)
- the agent's `state.db`, readable on this machine

## Usage

```bash
# first run downloads ~270 job records and ~55 job logs: expect a few minutes
node scripts/stats/build.mjs --db /path/to/state.db

# later runs are incremental — only new runs and their logs are fetched
pnpm stats --db /path/to/state.db

# refresh everything that is cached
pnpm stats --db /path/to/state.db --refresh

# without GitHub access, or without the agent database
node scripts/stats/build.mjs --no-github --db /path/to/state.db
node scripts/stats/build.mjs --no-costs
```

The result is `stats-build/index.html` plus `stats-build/data.json`, which holds
the same numbers in machine-readable form.

### Flags

- `--db <path>` — agent database. Defaults to `$MOTHERSHIP_STATE_DB`.
- `--out <dir>` — output directory, default `stats-build`.
- `--cache <dir>` — response cache, default `~/.cache/mothership-stats`.
- `--repo <owner/name>` — defaults to the repository `gh` reports for the checkout.
- `--since <YYYY-MM-DD>` — start of the window, default `2026-11-23`. Drives the
  agent database filter and the "days" counter.
- `--refresh` — ignore the job cache and re-download it.
- `--no-github` — skip the API entirely, render from cache only.
- `--no-costs` — skip the Claude cost extraction (no job logs downloaded).
- `--max-logs <n>` — stop after `n` new log downloads in one run; `0` (default)
  means no limit.

## Where each number comes from

- **Actions minutes** — `repos/{repo}/actions/runs` and `runs/{id}/jobs`, summed
  per job and per workflow.
- **Claude cost** — the action prints its result, including `total_cost_usd`, into
  the job log. That log is the only place the number exists for runs made before
  the `claude-usage` composite action existed, so the script parses it and caches
  the result. Tokens per run are *not* in the log; only cost, turns and duration.
  From new runs the `claude-usage-*.json` artifact is the better source.
- **Issues, PRs, flow times** — `issues`, `pulls`; a pull request counts as the
  work on issue `N` when its branch is `claude/issue-N`.
- **Commits** — `git rev-list --no-merges --count HEAD` in this checkout.
- **Agent tokens and cost** — `sessions`, `messages` and `session_model_usage` in
  `state.db`, priced by `prices.json` (two sets, list and budget, which is why the
  page shows a range).
- **Gateway notices** — user messages that start with `[IMPORTANT: Background` or
  `[OUT-OF-BAND` are excluded: they are process notifications, not conversation.

## Running from a timer

A timer does not read your shell profile, so `gh` may not find its login. Either
export `GH_CONFIG_DIR` pointing at a logged-in config, or give the timer a
`GH_TOKEN`. Without one the script stops immediately with that message instead of
failing halfway through.

## Publishing

```bash
npx wrangler pages deploy stats-build --project-name mothership-stats
```

Put the project behind Cloudflare Access — the page contains private project and
agent numbers. To refresh after a merge, run the command from a timer: one API
call tells you whether a new run or merge exists, and only then rebuild.

## Not derived

The e2e suite growth (test count and runtime per commit) is not in the API and is
not computed here; it was a one-off analysis.
