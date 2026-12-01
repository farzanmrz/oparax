#!/usr/bin/env bash
# qc-gates.sh [diff-range] — the QC deterministic gates, as ONE script so no
# session ever improvises the compound command (improvised versions have
# shipped bugs like `echo "tsc-exit:$?"` reporting head's exit, not tsc's).
#
# Gates (hard, exit 1 on failure): pnpm build · tsc --noEmit · pnpm test
# Report-only (never fails the script): residual Biome findings on the
# range's changed files — residual lint is /lint's job, not a gate.
#
# The skill-mirror hygiene check (are .claude/skills and .agents/skills
# symlinked correctly) was removed 2026-08-14: it checks repo tooling
# hygiene, not this feature's correctness, and gating unrelated feature
# QC on unrelated mirror drift was the wrong place for it. If mirror
# drift needs catching again, it belongs in /ship or its own periodic
# check, not blocking every QC round.
#
# Output contract: one "GATE <name>: PASS|FAIL" line per gate, failure
# excerpts only (trimmed), final "GATES: GREEN|RED". Exit 0 iff all hard
# gates passed.
set -uo pipefail
cd "$(git rev-parse --show-toplevel)" || exit 1

range="${1:-origin/beta...HEAD}"
fail=0

echo "GATE build: running (pnpm build typically takes 1-4 min; silence here is normal)..."
out="$(pnpm build 2>&1)"; rc=$?
if [ "$rc" -eq 0 ]; then
  echo "GATE build: PASS"
else
  fail=1; echo "GATE build: FAIL (exit $rc)"
  printf '%s\n' "$out" | grep -iE "error|failed" | head -20
fi

# Route types left by an earlier local dev server list pages that may no longer exist, and tsc
# then fails on files nobody wrote (run 154, November 29, 2026). They are generated and git-ignored.
rm -rf .next/dev/types
echo "GATE tsc: running..."
out="$(pnpm exec tsc --noEmit 2>&1)"; rc=$?
if [ "$rc" -eq 0 ]; then
  echo "GATE tsc: PASS"
else
  fail=1; echo "GATE tsc: FAIL (exit $rc)"
  printf '%s\n' "$out" | head -30
fi

# The whole test suite, every component's tests together, so a fix cannot quietly break something
# built earlier (owner, November 29, 2026: "make sure nothing else breaks so write tests also").
echo "GATE test: running..."
out="$(pnpm test 2>&1)"; rc=$?
if [ "$rc" -eq 0 ]; then
  echo "GATE test: PASS"
else
  fail=1; echo "GATE test: FAIL (exit $rc)"
  printf '%s\n' "$out" | grep -E "FAIL|Error|error|✗|×|expected|received|AssertionError" | head -40
fi

# Residual lint report (informational). NUL-safe file list; empty list = skip.
changed="$(git diff --name-only -z "$range" -- '*.ts' '*.tsx' '*.js' '*.jsx' 2>/dev/null | tr '\0' '\n' | sed '/^$/d')"
if [ -n "$changed" ]; then
  lint_out="$(printf '%s\n' "$changed" | tr '\n' '\0' | xargs -0 pnpm exec biome check --max-diagnostics=none --no-errors-on-unmatched 2>&1)"; lint_rc=$?
  if [ "$lint_rc" -eq 0 ]; then
    echo "LINT residual: none"
  else
    n="$(printf '%s\n' "$lint_out" | grep -cE "^::|lint/|format" || true)"
    echo "LINT residual: findings present (~$n lines; not a gate — /lint owns them)"
    printf '%s\n' "$lint_out" | tail -5
  fi
else
  echo "LINT residual: no matching changed files in $range"
fi

if [ "$fail" -eq 0 ]; then echo "GATES: GREEN"; else echo "GATES: RED"; fi
exit "$fail"
