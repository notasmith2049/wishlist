#!/usr/bin/env bash
# Deterministic spec gate for pull requests.
#
# A PR that changes behaviour must carry either an OpenSpec change
# (openspec/...) or the line `No spec: mechanical (<reason>)` in its body
# (the rule in AGENTS.md, "When a spec is required"). Docs, tests, specs and
# CI config alone never need a spec. No model, no cost: only git diff and grep.
#
# Env: BASE_SHA, HEAD_SHA (pull request base/head), PR_BODY.
set -euo pipefail

base=${BASE_SHA:?BASE_SHA is required}
head=${HEAD_SHA:?HEAD_SHA is required}
body=${PR_BODY:-}

mapfile -t changed < <(git diff --name-only "$base...$head")

# Paths that never carry behaviour (docs, tests, specs, CI, prose).
is_code() {
  case "$1" in
    docs/*|openspec/*|.github/*|tests/*|e2e/*) return 1 ;;
    *.md|*.mdx) return 1 ;;
    *.test.*|*.spec.*) return 1 ;;
    *) return 0 ;;
  esac
}

spec=0
code=()
for f in "${changed[@]}"; do
  case "$f" in openspec/*) spec=1 ;; esac
  if is_code "$f"; then code+=("$f"); fi
done

if [ "$spec" = 1 ]; then
  echo "ok: the PR carries openspec/ changes"
  exit 0
fi

if printf '%s\n' "$body" | grep -qi 'no spec: mechanical'; then
  echo "ok: the PR body carries 'No spec: mechanical'"
  exit 0
fi

if [ "${#code[@]}" -eq 0 ]; then
  echo "ok: no code changes (docs, tests, specs or CI only)"
  exit 0
fi

echo "::error title=Spec gate::Code changed without an OpenSpec change and without 'No spec: mechanical (<reason>)' in the PR body."
echo "Code files:"
printf '  %s\n' "${code[@]}"
echo
echo "Fix: add the OpenSpec change (openspec/changes/<name>/) to this PR, or add"
echo "'No spec: mechanical (<reason>)' to the PR body if the mechanical rule in"
echo "AGENTS.md really holds."
exit 1
