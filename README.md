# Aegora Backend

Aegora control-plane backend: agents, policies, preflight, approvals, trust/risk integration, payment orchestration, transactions, receipts, workers and PostgreSQL persistence.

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
- **RBAC:** after identity + workspace membership, services enforce Matrix A permissions from `workspace_memberships.role` (`OWNER` / `ADMIN` / `DEVELOPER` / `REVIEWER`). See `aegora-docs/PRD.md` §5.

Seed the demo workspace once (idempotent):

```bash
curl -X POST http://localhost:4000/v1/dev/bootstrap
```

That creates workspace `ws_demo` and memberships:

| Subject | Role | Local bearer |
| --- | --- | --- |
| `user_demo` | OWNER | `Bearer dev` or `Bearer dev:user_demo` |
| `user_admin` | ADMIN | `Bearer dev:user_admin` |
| `user_developer` | DEVELOPER | `Bearer dev:user_developer` |
| `user_reviewer` | REVIEWER | `Bearer dev:user_reviewer` |

Protected routes also need `X-Workspace-Id: ws_demo`.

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

Exercises ALLOW settle+receipt+timeline, REVIEW→approve→settle, BLOCK (limit), and DUPLICATE_REQUEST. Details: [`docs/DEMO.md`](docs/DEMO.md). Production auth/bootstrap gates and residual risks: [`docs/SECURITY.md`](docs/SECURITY.md). Container / Compose deploy: [`docs/DEPLOY.md`](docs/DEPLOY.md).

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
