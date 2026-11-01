# Verify command setup

The provided `scripts/verify.sh` is a **template**. It is intentionally strict and fails unless `package.json` and a committed `package-lock.json` exist. Do not interpret the template as proof that tests are configured.

Before activation, confirm the repository's package manager and test runner. For npm, define these scripts in your actual `package.json`:

- `format:check`
- `lint`
- `typecheck`
- `test:ci` (noninteractive test mode, runner-specific)
- `build`
- optional: `test:integration`

Then run:

```bash
bash scripts/verify.sh
```

If the repository uses pnpm/yarn, adapt the script and CI consistently rather than adding an unused npm lockfile. Integration tests should run in CI against disposable PostgreSQL/Redis/Hardhat dependencies, not persistent staging services. Never put production credentials in pull-request workflows.
