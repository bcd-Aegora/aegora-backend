#!/usr/bin/env bash
# Aegora local verification template — explicitly fail if the project is not scaffolded.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ ! -f package.json || ! -f package-lock.json ]]; then
  echo 'ERROR: npm package.json + package-lock.json required. Adapt this script if the actual repo uses pnpm/yarn.' >&2
  exit 2
fi
node - <<'NODE'
const p = require('./package.json');
const required = ['format:check','lint','typecheck','test:ci','build'];
const missing = required.filter(name => !p.scripts || !p.scripts[name]);
if (missing.length) {
  console.error('Required package.json scripts missing:', missing.join(', '));
  process.exit(2);
}
NODE

npm run format:check
npm run lint
npm run typecheck
npm run test:ci
if node -e 'process.exit(require("./package.json").scripts?.["test:integration"] ? 0 : 1)'; then
  npm run test:integration
fi
npm run build

git diff --check
printf '
Local checks completed. Review staged changes, security, API compatibility and CI independently.
'
