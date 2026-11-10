# Aegora Backend

Aegora control-plane backend: agents, policies, preflight, approvals, trust/risk integration, payment orchestration, transactions, receipts, workers and PostgreSQL persistence.

**Status:** NestJS 12 application shell. Domain modules for agents, policies, and payments are still placeholders.

## Run locally

Requires Node.js 24.9 or newer. Jest loads NestJS 12's ESM packages only on that line.

```bash
docker compose up -d
cp .env.example .env
npm install
npm run start:dev
```

- API: `http://localhost:4000/v1`
- Liveness: `http://localhost:4000/health/live`
- Readiness: `http://localhost:4000/health/ready`
- OpenAPI: `http://localhost:4000/docs`

`GET /health/live` is public. Every other controller route requires a bearer token from the configured OIDC issuer (`JWT_ISSUER` and `JWT_AUDIENCE`). Workspace role checks are not implemented yet.

```bash
npm run format:check
npm run lint
npm run typecheck
npm run test:ci
npm run test:e2e
npm run build
```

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
