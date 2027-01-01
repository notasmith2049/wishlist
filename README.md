# wishlist

A shared wishlist for gifts: browse the list, reserve something you want to bring,
and never buy the same thing twice. The public list is anonymous — others only see
that an item is taken, and the reservation can be cancelled from the same browser.

Built with Next.js (App Router) + Tailwind, tested with Vitest and Playwright.

## Commands

```bash
pnpm install
pnpm dev        # http://localhost:3000
pnpm lint
pnpm test
pnpm build
pnpm build && pnpm e2e   # Playwright serves the static export (out/) on :3100
```

## Deploy

GitHub Pages, from the `main` branch: `.github/workflows/deploy-pages.yml` runs the
static export (`output: "export"`, built with `NEXT_PUBLIC_BASE_PATH=/wishlist`) and
publishes `out/` to https://notasmith2049.github.io/wishlist/ . Pages source in the
repository settings is "GitHub Actions". There is no server: the page is plain files.

## How the work happens

Features are described as GitHub issues and built by agents (Claude Code in GitHub
Actions) under the rules in [AGENTS.md](AGENTS.md):
`claude-ready` label → implementation PR → review → owner merges. The intake agent
(Hermes) turns Telegram dictations into issues.

- `.github/workflows/` — `ci.yml` (spec gate, lint, test, build, e2e) and the
  `claude-*` workflows (implement, review, fix).
- `apps-script/` — the Google Sheets backend (setup in its README); the Pages build reads its URL from `NEXT_PUBLIC_WISHLIST_API_URL` (empty = seed data from `src/data/wishlist.ts`).
- `openspec/` — specs for every behaviour change.
