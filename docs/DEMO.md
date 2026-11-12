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

## Console

Sibling `aegora-frontend` with `NEXT_PUBLIC_API_BASE_URL` / proxy token set can show the same flows on `/preflight`, `/approvals`, `/transactions`, and `/trust` (live receipt anchors).
