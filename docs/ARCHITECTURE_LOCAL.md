# Backend Internal Architecture

**System-level PRD/ADRs:** https://github.com/bcd-Aegora/aegora-docs

```text
src/
├── app/                  # bootstrap/config/errors/observability
├── modules/
│   ├── agents/           # Role A
│   ├── policies/         # Role A
│   ├── preflight/        # Role A
│   ├── risk/             # shared integration
│   ├── trust/
│   ├── approvals/
│   ├── providers/
│   ├── payments/
│   ├── transactions/
│   ├── receipts/
│   └── audit/
├── infrastructure/       # adapters: Postgres, Redis, chain, x402
└── workers/              # only when required
```

Controller -> application use case -> domain. External dependencies behind ports, implemented by adapters. Avoid direct dependencies on other modules' private ORM models and repositories. Use typed public contracts.

Data migrations live in this repository. PostgreSQL is the authoritative operational store. Redis is non-authoritative. Solidity artifacts are consumed from a versioned contracts build/release.
