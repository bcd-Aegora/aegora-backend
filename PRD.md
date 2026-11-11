# Aegora Product Requirements Document

**Product:** Aegora  
**Domain:** Finance / Agentic Payment Governance  
**Release target:** Production-quality sandbox / testnet DApp  
**Canonical technical documentation:** [`aegora-docs`](https://github.com/bcd-Aegora/aegora-docs) (this file is a local working copy — prefer the docs repo when they differ)  
**Role A:** Architecture, Policy and Backend Integration Lead

## 1. Product definition

Aegora is a governance and trust control plane for autonomous AI-agent payments. It sits between an AI agent and payment rails to decide whether an intended financial action is permitted, whether it requires human review, whether the counterparty is acceptable, and what evidence must be retained after the transaction.

Aegora is not a cryptocurrency, exchange, generic wallet or token project. Its central value is **bounded delegated authority**.

## 2. Problem

Machine-payment protocols can let software agents pay for digital services, but organizations still need to control financial authority.

Aegora addresses:
- overspending or compromised-agent behavior;
- prompt-injection-induced purchases;
- duplicate payments from retries;
- provider/recipient substitution;
- high-risk purchases that require a human;
- weak evidence about what policy allowed a payment;
- lack of post-payment evidence linking request, settlement and response.

The core security principle is:

**The agent proposes the action; Aegora decides whether the financial action is permitted.**

## 3. V1 objectives

V1 must demonstrate that Aegora can:

1. register and control agents;
2. associate an agent with a bounded test wallet;
3. define versioned spending policies;
4. evaluate normalized payment requests deterministically;
5. return `ALLOW`, `REVIEW` or `BLOCK` with reason codes;
6. include risk and provider/trust evidence in preflight;
7. create a human approval request when required;
8. orchestrate a real sandbox/testnet x402 payment;
9. persist transaction/decision evidence;
10. anchor verification-relevant receipt/policy evidence on-chain;
11. expose the workflow through a Next.js console;
12. reconstruct the end-to-end audit timeline.

## 4. V1 non-goals

Do not add these until the core flow is stable:

- pooled custody of real customer funds;
- ICO/token economics;
- governance token;
- custom blockchain;
- ML/LLM authorization;
- production mainnet limits;
- complex escrow/arbitration;
- multi-protocol production support;
- microservices;
- Kubernetes;
- custom cryptography.

## 5. Actors

Canonical copy: `aegora-docs/PRD.md` §5.

### Workspace members (`WorkspaceRole`)

| `WorkspaceRole` | Persona | Responsibility |
| --- | --- | --- |
| `OWNER` | Workspace Owner | Creates agents, associates wallets, sets policies/budgets, pauses/revokes agents, monitors exposure; full workspace authority |
| `ADMIN` | Finance Admin | Sets budgets/policies, approves high-risk requests, monitors exposure within the workspace (not platform ops) |
| `DEVELOPER` | Developer / Agent Operator | Integrates an agent through Aegora's SDK/gateway and consumes decision/error codes |
| `REVIEWER` | Security / Risk Reviewer | Investigates unusual spend, policy versions, risk events and transaction evidence |

Matrix A permissions (enforced server-side): `agents:read|write|lifecycle`, `policies:read|write`, `preflight:run`, `approvals:read|decide`. Full table: `aegora-docs/PRD.md` §5.

### Non-membership actors

- **Service Provider** — provider/account relationship, not a workspace membership role
- **Platform Admin** — platform-scoped ops authorization (future), not `WorkspaceRole`
- **AI Agent** — runtime agent identity, not a human membership role

## 6. Flagship flow

1. Owner creates `ResearchBot`.
2. Owner associates a controlled test wallet.
3. Owner configures:
   - daily budget;
   - per-transaction maximum;
   - allowed network/asset;
   - provider/category rules;
   - approval threshold;
   - velocity limit;
   - expiry.
4. Agent requests a paid service.
5. Aegora normalizes the payment requirement.
6. Provider/trust evidence is loaded.
7. Risk rules evaluate duplicate/replay/velocity/anomaly conditions.
8. The policy engine evaluates the exact active policy version.
9. Aegora returns:
   - `BLOCK`: no payment;
   - `REVIEW`: approval request;
   - `ALLOW`: payment may proceed.
10. If allowed/approved, payment adapter performs the sandbox/testnet payment.
11. The paid request is retried and service response is received.
12. Aegora records hashes, transaction reference and outcome.
13. Verification-relevant evidence is anchored on-chain.
14. Provider metrics and dashboard analytics update.

## 7. Requirements

### F01 Authentication and workspace authorization — P0
- authenticated user is scoped to workspace (Bearer/OIDC identity + `X-Workspace-Id`);
- server enforces Matrix A `WorkspaceRole` permissions (`OWNER`, `ADMIN`, `DEVELOPER`, `REVIEWER`) — see §5;
- cross-workspace access is rejected;
- frontend role state is never treated as authoritative;
- Service Provider, Platform Admin and AI Agent are authorized outside `WorkspaceRole` (see §5).

### F02 Agent management — P0 — Role A
- create/list/get/update;
- associate workspace and wallet metadata;
- states: `ACTIVE`, `PAUSED`, `REVOKED`;
- pause/revoke immediately affects preflight.

### F03 Wallet association — P0
- store address/provider/network/custody metadata;
- never store raw private key in normal application DB;
- support bounded test wallet integration.

### F04 Policy management — P0 — Role A
Policy fields:
- daily budget;
- optional monthly budget;
- per-transaction maximum;
- approval threshold;
- provider allow/deny;
- service category restrictions;
- allowed asset/network;
- velocity limit;
- active time/expiry.

Policy changes create a new immutable version.

### F05 Deterministic policy engine — P0 — Role A
Input:
- normalized request;
- agent;
- active policy;
- provider/trust snapshot;
- risk snapshot;
- current budget/velocity state.

Output:
- `ALLOW | REVIEW | BLOCK`;
- reason codes;
- policy version;
- timestamp.

Canonical decision vocabulary is `ALLOW` / `REVIEW` / `BLOCK` (aegora-docs ADR-0009 / architecture/NAMING.md).

Example reason codes:
- `AGENT_INACTIVE`
- `POLICY_EXPIRED`
- `ASSET_NOT_ALLOWED`
- `NETWORK_NOT_ALLOWED`
- `PROVIDER_BLOCKED`
- `PROVIDER_NOT_VERIFIED`
- `PER_TX_LIMIT_EXCEEDED`
- `DAILY_BUDGET_EXCEEDED`
- `VELOCITY_LIMIT_EXCEEDED`
- `DUPLICATE_REQUEST`
- `APPROVAL_REQUIRED`
- `ALLOW_WITHIN_POLICY`

### F06 Preflight API — P0 — Role A
`POST /v1/preflight`

Responsibilities:
1. authenticate;
2. validate/normalize;
3. idempotency check;
4. load agent;
5. load policy snapshot;
6. obtain trust/risk snapshots;
7. evaluate policy;
8. persist decision;
9. create approval for REVIEW;
10. return stable typed response.

### F07 Human approval — P0
- approval shows amount, asset/network, provider, policy reason and risk flags;
- approve/reject before expiry;
- approver identity/timestamp recorded;
- stale approvals cannot be reused.

### F08 Provider/service registry — P0
- provider identity/payment destination;
- service endpoint/type/category;
- pricing/payment metadata;
- verification status;
- health/reliability evidence.

### F09 Risk controls — P0
At minimum:
- duplicate/replay;
- velocity;
- repeated failures;
- material amount/recipient change;
- incident state.

Use deterministic rules in V1.

### F10 x402 adapter — P0
- detect payment requirement;
- normalize details;
- run preflight before authorization;
- perform sandbox/testnet payment;
- retry resource request;
- capture settlement;
- prevent duplicate payment on retries.

### F11 Transaction and receipt ledger — P0
Persist:
- correlation/idempotency IDs;
- agent/service/provider;
- amount/asset/network;
- decision/policy version;
- approval reference;
- transaction hash;
- request hash;
- response hash;
- receipt hash;
- outcome.

### F12 On-chain evidence — P0
Contracts should support:
- provider/identity references where useful;
- policy commitment/revocation;
- receipt/evidence anchors;
- access control;
- events.

Sensitive payloads remain off-chain.

### F13 Audit timeline — P0
Reviewer can reconstruct:

`request -> preflight -> policy/risk/trust -> approval -> payment -> response -> receipt`

### F14 Dashboard — P1
- active agents;
- spend today;
- allow/review/block counts;
- pending approvals;
- recent transactions;
- provider reliability;
- incidents.

### F15 Developer SDK — P1
- guarded request wrapper;
- typed errors/reason codes;
- testnet default;
- correlation/receipt IDs;
- no secrets placed into LLM prompts.

## 8. Non-functional requirements

### Security
- least privilege;
- server-side authorization;
- no raw private keys in DB;
- secrets via environment/secret manager;
- request validation;
- rate limiting where exposed;
- replay/idempotency protection;
- only compact non-sensitive evidence on-chain.

### Reliability
- idempotent payment-sensitive operations;
- explicit transaction states;
- reconciliation for uncertain external results;
- bounded worker retries;
- correlation IDs end-to-end.

### Performance
Initial evaluation targets:
- policy-only evaluation p95 < 100 ms locally excluding external dependencies;
- standard authenticated API read p95 < 300 ms in shared test environment.

These are engineering targets, not production guarantees.

### Maintainability
- modules use public interfaces;
- domain logic remains framework-light;
- migrations version-controlled;
- ADR for significant architecture changes;
- OpenAPI updated with public API changes.

### Testability
- domain unit tests;
- application tests;
- repository/API integration tests;
- critical E2E;
- contract unit/negative tests.

## 9. Release plan

### R0 Foundation
Auth/workspace, Postgres, CI, app shell, Hardhat compile/test.

### R1 Governance vertical slice
Agent + policy + preflight + ALLOW/REVIEW/BLOCK.

### R2 Payment vertical slice
Provider service + x402 sandbox payment + transaction state.

### R3 Human control and risk
Approval + duplicate/replay + velocity.

### R4 Evidence and trust
Receipt anchoring + provider metrics + audit timeline.

### R5 Hardening
Security, E2E, observability, deployment, docs and reproducible demo.

## 10. Demo success criteria

The final demo should show:
- one ALLOW;
- one REVIEW -> approval;
- one BLOCK;
- one duplicate/replay rejected;
- exact policy version in evidence;
- on-chain evidence;
- frontend backed by real database/API;
- real frontend/backend-to-contract integration;
- reproducible setup;
- green CI.
