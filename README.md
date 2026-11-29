# Aegora Backend

Aegora control-plane backend: agents, policies, preflight, approvals, trust/risk integration, payment orchestration, transactions, receipts, workers and PostgreSQL persistence.

**Status:** NestJS 12 modular monolith. Live vertical slice: agents → policies → preflight (`ALLOW`/`REVIEW`/`BLOCK`) → human approvals. Settlement/payments come later.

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

- API: `http://localhost:4000/v1`
- Liveness: `http://localhost:4000/health/live`
- Readiness: `http://localhost:4000/health/ready`
- OpenAPI: `http://localhost:4000/docs`

### Auth (local vs production)

- **Local:** leave `JWT_ISSUER` empty. The API accepts `Authorization: Bearer dev` (subject `user_demo`) or `Bearer dev:<subject>`. Never use this in production.
- **Production:** set `JWT_ISSUER` and `JWT_AUDIENCE` to your OIDC issuer; only real JWTs are accepted.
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

```bash
npm run format:check
npm run lint
npm run typecheck
npm run test:ci
npm run test:e2e
npm run build
```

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
