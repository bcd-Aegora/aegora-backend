# Aegora Backend

Aegora control-plane backend: agents, policies, preflight, approvals, trust/risk integration, payment orchestration, transactions, receipts, workers and PostgreSQL persistence.

**Status:** scaffold / module placeholders — no runnable Node app yet (`package.json` lands in a follow-up).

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
