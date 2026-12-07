# Aegora Backend — Engineering Conventions

Companion to `README.md`. The control plane is implemented; that file has the run, auth, and chain modes.

**Canonical PRD and ADRs:** [aegora-docs](https://github.com/bcd-Aegora/aegora-docs)

## Architecture

Hybrid on/off-chain system; **Modular Monolith** organized as domain modules with **Hexagonal/Ports-and-Adapters** boundaries.

Module domains in `src/modules`: `identity`, `workspaces`, `memberships`, `agents`, `policies`, `preflight`, `risk`, `trust`, `approvals`, `providers`, `services`, `payments`, `transactions`, `receipts`, `chain-sync`, `audit`.

Suggested module shape where needed: `domain/`, `application/`, `ports/`, `infrastructure/`, `presentation/`. Start small; create extra folders only when they clarify responsibilities.

## Critical financial invariants

- Always enforce RBAC and workspace isolation server-side.
- Agents cannot bypass deterministic financial policy.
- `REVIEW` requires a valid, unexpired approval; `BLOCK` must never settle.
- Explicit idempotency and DB constraints prevent duplicate authorization.
- Reserve budget atomically across concurrent requests.
- Wallet signer control must enforce actual permissions; on-chain hash alone is not enforcement.
- Never store raw wallet keys in DB or agent prompts.

## Verification

`npm run verify` runs format, lint, typecheck, `test:ci`, e2e, and build. CI in `.github/workflows/ci.yml` runs the same family of checks.

## Repo boundary

Backend owns OpenAPI, DB migrations, workers, x402 gateway/adapter, risk/trust/policy services and integration adapters. Never create a separate database, gateway or SDK repo for V1.
