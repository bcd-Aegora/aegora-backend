#!/usr/bin/env bash
# Review aid: lists risky paths; deliberately does NOT automatically approve/commit/push.
set -euo pipefail
cd "$(dirname "$0")/.."
git diff --check
printf '
-- Working tree status --
'
git status --short
printf '
-- Files changed from origin/main (if available) --
'
if git rev-parse --verify origin/main >/dev/null 2>&1; then
  git diff --name-status origin/main...HEAD
else
  git diff --name-status HEAD
fi
printf '
-- Sensitive file patterns to manually inspect --
'
(git diff --name-only HEAD; git diff --cached --name-only) | sort -u | grep -E '(^|/)(\.github/workflows|contracts|auth|payment|policy|wallet|migrations|package(-lock)?\.json|\.env)' || true
printf '
Do not push until you inspect the FULL diff and verify no secrets are staged.
'
