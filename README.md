<p align="center">
  <img src="https://github.com/bcd-Aegora/aegora-frontend/raw/main/public/aeri/aegora-brand-mark.png" alt="Aegora" width="128" />
</p>

# Aegora Backend

Aegora control-plane backend: agents, policies, preflight, approvals, trust/risk integration, payment orchestration, transactions, receipts, workers and PostgreSQL persistence.

Thin agent integrator package (PRD F15): [`packages/aegora-agent-sdk`](packages/aegora-agent-sdk) — guarded preflight → settle wrapper; does not decide policy and never takes signing keys.

**Status:** NestJS 12 modular monolith. Live vertical slice: agents → policies → providers/services (`payTo`) → preflight (`ALLOW`/`REVIEW`/`BLOCK`) → human approvals → bound payment authorization → PaymentManager gate → settlement (`POST /v1/payments/settle`). Default `PAYMENT_ADAPTER=stub` is not a real payment. Default `PAYMENT_MANAGER_MODE=inprocess` mirrors authorize/consume rules locally (not a chain tx). Set `PAYMENT_MANAGER_MODE=rpc` with RPC URL, PaymentManager address, and authorizer key for on-chain auth txs. Set `PAYMENT_ADAPTER=x402` with facilitator URL + `PAYMENT_SIGNER_MODE=env` + `PAYMENT_SIGNER_PRIVATE_KEY` (+ PaymentManager address) for sandbox exact settlement via `@x402/*` (never commit keys).

## Run locally

Requires Node.js 24.9 or newer. Jest loads NestJS 12's ESM packages only on that line.

```bash
docker compose up -d
cp .env.example .env
npm install
npx prisma migrate deploy
npm run start:dev
```

Postgres is published on **localhost:5434** (see `docker-compose.yml`) so it does not fight a Windows PostgreSQL install on 5432/5433. Redis stays on 6379.

The production-shaped stack (`docker-compose.prod.yml`) does not publish the API. The console reaches it on the private `aegora-private` network (`http://aegora-api:4000`). The API is not attached to the public proxy network. Local wiring for the dev stack is `docker-compose.private.yml`. See [`docs/DEPLOY.md`](docs/DEPLOY.md).

- API: `http://localhost:4000/v1`
- Liveness: `http://localhost:4000/health/live`
- Readiness: `http://localhost:4000/health/ready` (postgres + redis required; `blockchain_rpc` informational)
- OpenAPI: `http://localhost:4000/docs`

Export the OpenAPI document for frontend type generation (writes `openapi/openapi.json`):

```bash
npm run openapi:export
```

Sibling frontend checkout: `npm run openapi:sync` in `aegora-frontend` copies this file and regenerates TS types.

### Auth (local vs production)

- **Local:** leave `JWT_ISSUER` empty. The API accepts `Authorization: Bearer dev` (subject `user_demo`) or `Bearer dev:<subject>`. Never use this in production.
- **Production:** set `JWT_ISSUER` and `JWT_AUDIENCE` to your OIDC issuer; only real JWTs are accepted.
- **Account status:** `GET /v1/me` returns `{ subject, email, emailVerified, workspaces }`. When the access token predates email verification, the API asks the IdP's userinfo endpoint (needs the `openid` scope), so a console can poll it from a "please verify your email" screen; a newly verified email binds pending invites in the same call. Under `Bearer dev` it reports `emailVerified: true` with no email.
- **RBAC:** after identity + workspace membership, services enforce Matrix A permissions from `workspace_memberships.role` (`OWNER` / `ADMIN` / `DEVELOPER` / `REVIEWER`). See `aegora-docs/PRD.md` §5.

Seed the demo workspace once (idempotent):

```bash
curl -X POST http://localhost:4000/v1/dev/bootstrap
```

That creates workspace `ws_demo` and memberships:

| Subject          | Role      | Local bearer                           |
| ---------------- | --------- | -------------------------------------- |
| `user_demo`      | OWNER     | `Bearer dev` or `Bearer dev:user_demo` |
| `user_admin`     | ADMIN     | `Bearer dev:user_admin`                |
| `user_developer` | DEVELOPER | `Bearer dev:user_developer`            |
| `user_reviewer`  | REVIEWER  | `Bearer dev:user_reviewer`             |

Protected routes also need `X-Workspace-Id: ws_demo`.

`GET /v1/preflight/decision-counts?day=YYYY-MM-DD` (`payments:read`) returns the Allow, Review and Block counts for one UTC day, including blocked requests that never reach payment. `day` defaults to today.

```bash
npm run format:check
npm run lint
npm run typecheck
npm run test:ci
npm run test:e2e
npm run build
```

### Demo smoke (API must be running)

```bash
npm run demo:smoke
```

Exercises ALLOW settle+receipt+timeline, REVIEW→approve→settle, BLOCK (limit), and DUPLICATE_REQUEST. Details: [`docs/DEMO.md`](docs/DEMO.md). Local Hardhat receipt anchor (+ optional on-chain payments): [`docs/HARDHAT_EVIDENCE.md`](docs/HARDHAT_EVIDENCE.md) — `npm run demo:env:hardhat` or `demo:env:hardhat:pm`, then `npm run demo:smoke:chain`. Production auth/bootstrap gates and residual risks: [`docs/SECURITY.md`](docs/SECURITY.md). Container / Compose deploy: [`docs/DEPLOY.md`](docs/DEPLOY.md).

## Chain adapter modes

`CHAIN_ADAPTER` supports:

- `disabled` (default): every chain call throws `ChainDisabledError`; no RPC call or network startup.
- `fake`: deterministic in-memory adapter for unit tests and modules that consume `CHAIN_PORT`.
- `ethers`: real ethers 6 adapter using the deployed contract ABIs and manifest.

When using `ethers`, set `BLOCKCHAIN_RPC_URL`, `CHAIN_ID`, `AEGORA_DEPLOYMENT_MANIFEST_PATH`, `OPERATOR_PRIVATE_KEY`, and `SETTLEMENT_SIGNER_PRIVATE_KEY`. The operator key needs Registry `REGISTRAR_ROLE` and PaymentManager `AUTHORIZER_ROLE`; the settlement signer needs Vault `EXECUTOR_ROLE`. The keys must be different and must never be committed or logged.

```bash
CHAIN_ADAPTER=fake npm run test:ci

# Optional local Hardhat integration test
# Run in aegora-contracts: npm run node:local, then npm run deploy:local
RUN_CHAIN_INTEGRATION=1 CHAIN_ADAPTER=ethers \
BLOCKCHAIN_RPC_URL=http://127.0.0.1:8545 CHAIN_ID=31337 \
AEGORA_DEPLOYMENT_MANIFEST_PATH=../aegora-contracts/deployments/hardhat-31337.json \
OPERATOR_PRIVATE_KEY="$OPERATOR_PRIVATE_KEY_LOCAL" \
SETTLEMENT_SIGNER_PRIVATE_KEY="$SETTLEMENT_SIGNER_PRIVATE_KEY_LOCAL" \
npm run test:integration
```

Hardhat default account keys are public local-test keys only. Never use them outside a local node or on a public/live network.

### On-chain payments

With `PAYMENT_MANAGER_MODE=rpc` a payment is authorized on the PaymentManager and then paid by `SpendVault.executePayment`, which transfers the settlement token and records the transaction hash. It needs `CHAIN_ADAPTER=ethers`. `PAYMENT_ADAPTER=x402` is rejected in this mode.

With `PAYMENT_MANAGER_MODE=rpc-v2` the same flow runs on Protocol V2: `AegoraPaymentManager` authorizes and the multi-asset `AegoraSpendVault` pays. The authorizer and the settlement signer are separate keys, and the path reads `BLOCKCHAIN_RPC_URL`, `CHAIN_ID` and a schema v2 deployment manifest, not `CHAIN_ADAPTER`. `REVIEW` payments fail closed until approver signature collection exists, and `PAYMENT_ADAPTER=x402` is rejected.

- `SETTLED`: the vault transferred the amount.
- `FAILED`: the chain shows nothing was paid (for example, not enough vault balance). The budget is released.
- `UNCERTAIN`: the outcome could not be read. The budget stays held and nothing retries it.

To finish a transaction left `SUBMITTED` or `UNCERTAIN`, call `POST /v1/payments/transactions/{id}/reconcile` (needs `payments:execute`). It reads the chain and never pays: a used authorization becomes `SETTLED`; a revoked one, or one past its expiry by block time, becomes `FAILED`; anything else is left as it is. Nothing calls it automatically, and the stub and x402 adapters answer `PAYMENT_RECONCILIATION_UNAVAILABLE`.

Creating or changing an agent, provider, or policy enqueues a Registry sync ([ADR-0011](https://github.com/bcd-Aegora/aegora-docs/blob/main/adr/0011-sync-lifecycle-to-registry.md)). With `CHAIN_ADAPTER=disabled` (the default) those jobs do not write to a chain. Funding the vault is still a separate step. On a local chain:

1. In `aegora-contracts`: `npm run node:local`, then `npm run deploy:local`.
2. Set the `ethers` variables above, `PAYMENT_MANAGER_MODE=rpc`, and map the request's asset to the test token, for example `AEGORA_ASSET_ADDRESS_MAP={"eip155:84532:USDC":"<MockERC20 address from the manifest>"}`. Local chain 31337 stands in for any request network; any other chain must match it.
3. Start the API, create a payment request, run `npm run chain:setup -- <paymentRequestId>`, then settle it.

Canonical product PRD, architecture and ADRs: [`aegora-docs`](https://github.com/bcd-Aegora/aegora-docs).

Read:

1. [`aegora-docs` PRD / architecture / ADRs](https://github.com/bcd-Aegora/aegora-docs)
2. `AGENTS.md`
3. `docs/ARCHITECTURE_LOCAL.md`
4. `ROLE_A_SCOPE.md`
5. `README_ENGINEERING.md`

## Suggested source layout

```text
src/
├── main.ts
├── app/
│   ├── config/
│   ├── http/
│   ├── errors/
│   └── observability/
├── modules/
│   ├── identity/
│   ├── workspaces/
│   ├── memberships/
│   ├── agents/
│   ├── policies/
│   ├── preflight/
│   ├── approvals/
│   ├── providers/
│   ├── services/
│   ├── risk/
│   ├── trust/
│   ├── payments/
│   ├── transactions/
│   ├── receipts/
│   ├── chain-sync/
│   └── audit/
├── infrastructure/
│   ├── database/
│   ├── redis/
│   ├── blockchain/
│   ├── x402/
│   └── auth/
└── workers/
```

A mature module may use:

```text
module/
├── domain/
├── application/
├── ports/
├── infrastructure/
└── presentation/
```

Do not mechanically create every layer before it is useful.
