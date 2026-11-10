# Backend Internal Architecture

**System-level PRD/ADRs:** https://github.com/bcd-Aegora/aegora-docs

Runtime: NestJS 12 on Node.js 24, Prisma 7 against PostgreSQL, BullMQ against Redis, OpenAPI from `@nestjs/swagger`, and OIDC bearer verification behind `OidcAuthGuard`. See ADR-0008 in `aegora-docs`.

```text
src/
├── app/                  # bootstrap/config/errors/observability
├── modules/
│   ├── identity/         # OIDC auth + workspace membership port
│   ├── agents/           # Role A — lifecycle APIs (implemented)
│   ├── policies/         # Role A — immutable versions + hash (implemented)
│   ├── preflight/        # Role A — evaluate + persist decision (implemented)
│   ├── approvals/        # Role A — human REVIEW decisions (implemented)
│   ├── risk/             # shared integration
│   ├── trust/
│   ├── providers/
│   ├── payments/
│   ├── transactions/
│   ├── receipts/
│   ├── health/
│   └── audit/
├── infrastructure/       # adapters: Postgres, Redis, chain, x402
└── workers/              # only when required
```

HTTP errors use `{ error: { code, message, correlationId } }`. Workspace-scoped routes require `Authorization: Bearer …` and `X-Workspace-Id`.

Controller -> application use case -> domain. External dependencies behind ports, implemented by adapters. Avoid direct dependencies on other modules' private ORM models and repositories. Use typed public contracts.

Data migrations live in this repository. PostgreSQL is the authoritative operational store. Redis is non-authoritative. Solidity artifacts are consumed from a versioned contracts build/release.
