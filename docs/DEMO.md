# Local demo smoke

Reproducible path covering PRD demo criteria: **ALLOW**, **REVIEW → approve**, **BLOCK**, **duplicate/replay**, receipt hash, and audit timeline.

## Prerequisites

```bash
docker compose up -d
cp .env.example .env   # JWT_ISSUER empty for Bearer dev
npm install
npx prisma migrate deploy
npm run start:dev
```

Health (public, no auth):

| Endpoint | Meaning |
| --- | --- |
| `GET /health/live` | Process is up |
| `GET /health/ready` | **Required:** `postgres`, `redis`. **Info:** `blockchain_rpc` is `skipped` when `BLOCKCHAIN_RPC_URL` is unset, or `ok`/`down` when set — never fails readiness alone |

Defaults assumed:

- `PAYMENT_ADAPTER=stub` (not a real payment)
- `PAYMENT_MANAGER_MODE=inprocess` (local gate, not a chain tx)
- `EVIDENCE_ANCHOR_MODE=inprocess` (receipt mark `inprocess:<hash>`, not on-chain)

## Run

With the API listening on `http://localhost:4000`:

```bash
npm run demo:smoke
```

Optional env:

| Variable | Default |
| --- | --- |
| `AEGORA_API_BASE` | `http://localhost:4000` |
| `AEGORA_WORKSPACE_ID` | `ws_demo` |
| `AEGORA_API_TOKEN` | `dev` |

## What it proves

1. Bootstrap workspace + `prov_demo` catalog
2. Agent + policy version
3. ALLOW preflight → settle → receipt → audit timeline
4. REVIEW → human approve → settle
5. BLOCK on per-transaction limit
6. BLOCK on duplicate fingerprint with a new idempotency key

## PRD §10 demo checklist

| Criterion | How this repo covers it |
| --- | --- |
| One ALLOW | `demo:smoke` ALLOW path + settle |
| One REVIEW → approval | smoke REVIEW → approve → settle |
| One BLOCK | smoke per-tx limit BLOCK |
| Duplicate/replay rejected | smoke DUPLICATE_REQUEST / fingerprint clash |
| Exact policy version in evidence | receipt + audit timeline include `policyVersion` / `policyHash` |
| On-chain evidence | Default smoke: `inprocess`. Local Hardhat: [`HARDHAT_EVIDENCE.md`](HARDHAT_EVIDENCE.md) + `npm run demo:smoke:chain` (`ANCHORED` via `AegoraRegistry`) |
| Frontend + real API/DB | sibling `aegora-frontend` against this API with Postgres via compose |
| Frontend/backend↔contract | ABIs + rpc evidence; optional `demo:env:hardhat:pm` pays on a local Hardhat chain through the SpendVault (test token) |
| Reproducible setup | this doc + `npm run demo:smoke` |
| Green CI | unit + `test:e2e` in CI (in-memory Nest; not Postgres/RPC proof) |

## Console

Sibling `aegora-frontend` with `NEXT_PUBLIC_API_BASE_URL` / proxy token set can show the same flows on `/preflight`, `/approvals`, `/transactions`, and `/trust` (live receipt anchors).

## Security

Production fail-closed rules, header baseline, and residual risks: [`SECURITY.md`](SECURITY.md). Local demo uses `Bearer dev` only when `JWT_ISSUER` is empty — never on a shared network.

## Deploy

Container / Compose (`--profile app`): [`DEPLOY.md`](DEPLOY.md).

## On-chain evidence (local Hardhat)

[`HARDHAT_EVIDENCE.md`](HARDHAT_EVIDENCE.md) — `npm run demo:env:hardhat` then `npm run demo:smoke:chain`.
