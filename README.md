<p align="center">
  <img src="https://github.com/bcd-Aegora/aegora-frontend/raw/main/public/aeri/aegora-brand-mark.png" alt="Aegora" width="128" />
</p>

# Aegora Backend

Aegora control-plane backend: agents, policies, preflight, approvals, trust and risk, payment orchestration, transactions, receipts, webhooks, background workers and PostgreSQL persistence.

Thin agent integrator package (PRD F15): [`packages/aegora-agent-sdk`](packages/aegora-agent-sdk). It is a guarded preflight → settle wrapper. It does not decide policy and never takes signing keys.

**Status:** NestJS 12 modular monolith. The live slice runs: agents → policies → providers and services (`payTo`) → preflight (`ALLOW` / `REVIEW` / `BLOCK`) → human approvals → bound payment authorization → PaymentManager gate → settlement (`POST /v1/payments/settle`).

- The default `PAYMENT_ADAPTER=stub` is not a real payment.
- The default `PAYMENT_MANAGER_MODE=inprocess` mirrors the authorize and consume rules locally. It does not send a chain transaction.
- `PAYMENT_MANAGER_MODE=rpc-v2` is the Protocol V2 path. Approvals carry EIP-712 wallet signatures, and the SpendVault settles on chain. See [Payment lifecycle](#payment-lifecycle).
- For sandbox x402 settlement, set `PAYMENT_ADAPTER=x402` with the facilitator URL, `PAYMENT_SIGNER_MODE=env`, `PAYMENT_SIGNER_PRIVATE_KEY` and the PaymentManager address. Never commit keys.

## Run locally

Requires Node.js 24.9 or newer. Jest loads NestJS 12's ESM packages only on that line.

```bash
docker compose up -d
cp .env.example .env
npm install
npx prisma migrate deploy
npm run start:dev
```

PostgreSQL is published on **localhost:5434** (see `docker-compose.yml`) so it does not conflict with a Windows PostgreSQL install on 5432 or 5433. Redis stays on 6379.

The production-shaped stack (`docker-compose.prod.yml`) does not publish the API. The console reaches it on the private `aegora-private` network (`http://aegora-api:4000`). The API is not attached to the public proxy network. Local wiring for the dev stack is `docker-compose.private.yml`. See [`docs/DEPLOY.md`](docs/DEPLOY.md).

- API: `http://localhost:4000/v1`
- Liveness: `http://localhost:4000/health/live`
- Readiness: `http://localhost:4000/health/ready` (PostgreSQL and Redis are required; `blockchain_rpc` is informational)
- OpenAPI: `http://localhost:4000/docs`

Export the OpenAPI document for frontend type generation (writes `openapi/openapi.json`):

```bash
npm run openapi:export
```

In a sibling frontend checkout, `npm run openapi:sync` copies this file and regenerates the TypeScript types.

## Auth and roles

- **Local:** leave `JWT_ISSUER` empty. The API accepts `Authorization: Bearer dev` (subject `user_demo`) or `Bearer dev:<subject>`. Never use this in production.
- **Production:** set `JWT_ISSUER` and `JWT_AUDIENCE` to your OIDC issuer. Only real JWTs are accepted.
- **API keys:** `POST /v1/api-keys` creates a workspace key. The secret (`agk_live_…`) is returned once and stored only as a SHA-256 hash. Send it as `Authorization: Bearer agk_live_…`. The API records `lastUsedAt`.
- **Account status:** `GET /v1/me` returns `{ subject, email, emailVerified, workspaces }`. When the access token predates email verification, the API asks the IdP's userinfo endpoint (this needs the `openid` scope), so the console can poll from a "verify your email" screen. A newly verified email binds pending invites in the same call. Under `Bearer dev` it reports `emailVerified: true` with no email.
- **Approval wallets:** `POST /v1/me/wallet/challenge` issues a one-time EIP-4361 message. `POST /v1/me/wallet` links the wallet once the challenge is signed. `DELETE /v1/me/wallet` unlinks it.
- **RBAC:** after identity and workspace membership, services enforce the permission matrix from `workspace_memberships.role` (`OWNER` / `ADMIN` / `DEVELOPER` / `REVIEWER`). See `aegora-docs/PRD.md` §5.

Seed the demo workspace once (idempotent):

```bash
curl -X POST http://localhost:4000/v1/dev/bootstrap
```

This creates workspace `ws_demo` and these memberships:

| Subject          | Role      | Local bearer                           |
| ---------------- | --------- | -------------------------------------- |
| `user_demo`      | OWNER     | `Bearer dev` or `Bearer dev:user_demo` |
| `user_admin`     | ADMIN     | `Bearer dev:user_admin`                |
| `user_developer` | DEVELOPER | `Bearer dev:user_developer`            |
| `user_reviewer`  | REVIEWER  | `Bearer dev:user_reviewer`             |

Protected routes also need `X-Workspace-Id: ws_demo`.

`GET /v1/preflight/decision-counts?day=YYYY-MM-DD` (`payments:read`) returns the ALLOW, REVIEW and BLOCK counts for one UTC day, including blocked requests that never reach payment. `day` defaults to today.

## Payment lifecycle

- `POST /v1/preflight` evaluates the active policy and risk, persists the decision and reason codes, and reserves budget for eligible requests. `ALLOW` can proceed to settlement, `REVIEW` needs approval, and `BLOCK` stops the request.
- `GET /v1/approvals/:id/signing-payload` returns the EIP-712 payload that an approver signs. In `rpc-v2`, `POST /v1/approvals/:id/approve` requires a signature from a linked approver wallet. The backend rejects a missing signature, a signature from another signer, and a signature over a changed amount. It also refuses the decision if the wallet was unlinked after signing. Rejection does not need a signature.
- `POST /v1/payments/settle` uses the payment mode below. Settling a `REVIEW` decision requires an approved approval. A confirmed failure releases the reservation. An uncertain chain outcome keeps it held. For an unresolved on-chain transaction, `POST /v1/payments/transactions/:id/reconcile` reads chain state to reconcile the previous attempt without starting another transfer.

| Mode | Behavior |
| --- | --- |
| `PAYMENT_MANAGER_MODE=inprocess` + `PAYMENT_ADAPTER=stub` (default) | Exercises local authorization and simulates settlement. |
| `PAYMENT_ADAPTER=x402` | Facilitator sandbox path with an explicitly configured controlled signer. Used outside on-chain vault modes. |
| `PAYMENT_MANAGER_MODE=rpc-v2` | Authorizes on the Protocol V2 PaymentManager and settles from the SpendVault. Uses separate authorizer and executor roles, a schema V2 deployment manifest and an asset-address map. Reads `BLOCKCHAIN_RPC_URL`, `CHAIN_ID` and the manifest, not `CHAIN_ADAPTER`. |
| `PAYMENT_MANAGER_MODE=rpc` | Legacy V1 path with `CHAIN_ADAPTER=ethers` and a V1 deployment manifest. |

`rpc-v2` rejects `PAYMENT_ADAPTER=x402`. Creating or changing an agent, provider or policy enqueues a Registry sync ([ADR-0011](https://github.com/bcd-Aegora/aegora-docs/blob/main/adr/0011-sync-lifecycle-to-registry.md)). With `CHAIN_ADAPTER=disabled` (the default), those jobs do not write to a chain. Funding the vault is a separate step. Configure `EVIDENCE_ANCHOR_MODE=rpc-v2` separately to anchor receipts on chain, one transaction per receipt. With `rpc-v2-batch`, receipts wait until `POST /v1/receipts/anchor-batch` writes one Merkle root for up to 200 of them; `GET /v1/receipts/:id/proof` then returns the proof and checks it on chain.

Transaction outcomes:

- `SETTLED`: the vault transferred the amount.
- `FAILED`: the chain shows nothing was paid (for example, the vault balance was too low). The budget is released.
- `UNCERTAIN`: the outcome could not be read. The budget stays held until reconciliation reads the outcome from the chain. It never retries the payment.

To finish a transaction left `SUBMITTED` or `UNCERTAIN`, call `POST /v1/payments/transactions/{id}/reconcile` (needs `payments:execute`). It reads the chain and never pays. A used authorization becomes `SETTLED`. A revoked one, or one past its expiry by block time, becomes `FAILED`. Anything else is left as it is. The API also does this itself every minute for payments unfinished for more than 2 minutes. For services without a URL, the stub and x402 adapters answer `PAYMENT_RECONCILIATION_UNAVAILABLE`.

### Paying a URL service (x402, testnet only)

Aegora can call a third-party x402 service, pay it in Base Sepolia USDC and return what it sends back.

1. An Owner or Admin registers a service with `endpointUrl` and `maxPriceBaseUnits` on network `eip155:84532`. Developers cannot create or resume one.
2. `POST /v1/services/{serviceId}/quote` returns the current price.
3. Run `POST /v1/preflight` with that amount, asset `USDC` and the service as `providerId`.
4. `POST /v1/payments/settle` checks that the service still asks for the registered recipient and the preflighted amount, signs, calls it, and reads the result from the chain.
5. `GET /v1/payments/transactions/{id}/delivery` returns the response. Treat it as untrusted data.

It needs `PAYMENT_ADAPTER=x402`, `PAYMENT_MANAGER_MODE=inprocess`, `PAYMENT_SIGNER_MODE=env`, `PAYMENT_SIGNER_PRIVATE_KEY` and `BLOCKCHAIN_RPC_URL` for chain 84532. Other settings refuse the payment before anything is reserved or signed.

Only the backend limits what this wallet pays: no contract does. Use a new key that never held real funds and keep its balance small.

A payment can be `SETTLED` while delivery failed. Aegora does not pay again. Only `GET` to the registered URL is supported.

### Agent vault view

`GET /v1/agents/:id/vault` (needs `agents:read`) shows the agent's on-chain `AegoraSpendVault` balance next to its budget: daily limit, spent today, what one payment can move now, and issues that would make an allowed payment fail on chain. It is advisory. Preflight still makes the decision. The response's `availability` is `ok`, `not_configured` (this deployment does not pay through on-chain vaults) or `unreachable` (the chain could not be read). Reads are cached for 10 seconds.

### Ops status

`GET /v1/ops/status` (owners and admins) reports dependency health, the chain head, backend wallet balances (public addresses only), chain-sync jobs and 24-hour payment outcomes. Issues are listed first. Chain reads are cached for 15 seconds.

## Webhooks

`POST /v1/webhooks` registers an HTTP(S) endpoint for one or more of `approval.requested`, `approval.approved`, `approval.rejected` and `payment.settled`. Each delivery is signed with HMAC-SHA256 over `<unix seconds>.<body>` and sent in the `x-aegora-signature` header as `t=<unix seconds>,v1=<hex>`. Signing secrets are encrypted at rest with `WEBHOOK_SECRET_ENCRYPTION_KEY`. `POST /v1/webhooks/:id/test` sends a signed test event.

A failed delivery is retried after 1 min, 5 min, 30 min, 2 h and 6 h, then marked `FAILED`. Delivery is at least once: ignore repeats by the `x-aegora-delivery` header. `GET /v1/webhooks/:id/deliveries` lists recent ones and `POST …/deliveries/:deliveryId/retry` sends a failed one again. Private, link-local and metadata addresses are blocked, both when a URL is saved and again at delivery.

Set `APPROVAL_EMAIL_ADAPTER=mailgun` to also email approvers when a payment needs review (at most 20 alerts per workspace per hour).

## Chain adapter modes

`CHAIN_ADAPTER` supports:

- `disabled` (default): every chain call throws `ChainDisabledError`. No RPC call or network startup happens.
- `fake`: deterministic in-memory adapter for unit tests and modules that consume `CHAIN_PORT`.
- `ethers`: real ethers 6 adapter using the deployed contract ABIs and manifest.

When using `ethers`, set `BLOCKCHAIN_RPC_URL`, `CHAIN_ID`, `AEGORA_DEPLOYMENT_MANIFEST_PATH`, `OPERATOR_PRIVATE_KEY` and `SETTLEMENT_SIGNER_PRIVATE_KEY`. The operator key needs Registry `REGISTRAR_ROLE` and PaymentManager `AUTHORIZER_ROLE`. The settlement signer needs Vault `EXECUTOR_ROLE`. The keys must be different and must never be committed or logged.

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

Hardhat default account keys are public local-test keys only. Never use them outside a local node or on a public or live network.

### On-chain payments

With `PAYMENT_MANAGER_MODE=rpc`, a payment is authorized on the PaymentManager and then paid by `SpendVault.executePayment`, which transfers the settlement token and records the transaction hash. It needs `CHAIN_ADAPTER=ethers`.

With `PAYMENT_MANAGER_MODE=rpc-v2`, the same flow runs on Protocol V2: `AegoraPaymentManager` authorizes and the multi-asset `AegoraSpendVault` pays. The authorizer and the settlement signer are separate keys. A `REVIEW` payment settles only after its approval carries a valid wallet signature (see [Payment lifecycle](#payment-lifecycle)).

On a local chain:

1. In `aegora-contracts`, run `npm run node:local`, then `npm run deploy:local`.
2. Set the `ethers` variables above, `PAYMENT_MANAGER_MODE=rpc`, and map the request's asset to the test token. For example: `AEGORA_ASSET_ADDRESS_MAP={"eip155:84532:USDC":"<MockERC20 address from the manifest>"}`. Local chain 31337 stands in for any request network. Any other chain must match it.
3. Start the API, create a payment request, run `npm run chain:setup -- <paymentRequestId>`, then settle it.

## Demo and checks

```bash
npm run demo:smoke
```

The demo smoke run (API must be running) exercises ALLOW settle with receipt and timeline, REVIEW then approve then settle, BLOCK on a limit, and DUPLICATE_REQUEST. Details are in [`docs/DEMO.md`](docs/DEMO.md). For a local Hardhat receipt anchor and optional on-chain payments, see [`docs/HARDHAT_EVIDENCE.md`](docs/HARDHAT_EVIDENCE.md): run `npm run demo:env:hardhat` or `demo:env:hardhat:pm`, then `npm run demo:smoke:chain`. Production auth and bootstrap gates, and residual risks, are in [`docs/SECURITY.md`](docs/SECURITY.md).

`npm run verify` runs formatting, lint, typecheck, unit tests, end-to-end tests and the build.

## API overview

All routes are under `/v1` except health.

| Area | Endpoints |
| --- | --- |
| Account | `GET /v1/me` |
| Workspaces and members | `POST /v1/workspaces`, `GET /v1/workspaces`, `GET /v1/workspaces/quota`, `PATCH` and `DELETE /v1/workspaces/:workspaceId`, `GET` and `POST /v1/workspaces/:workspaceId/members`, `PATCH` and `DELETE …/members/:membershipId`, `POST …/members/:membershipId/resend-invite` |
| Agents | `POST /v1/agents`, `GET /v1/agents`, `GET` and `PATCH /v1/agents/:id`, `POST /v1/agents/:id/pause`, `…/resume`, `…/revoke`, `GET /v1/agents/:id/vault` |
| Policies | `POST` and `GET /v1/agents/:agentId/policies`, `GET /v1/policies/:id`, `POST /v1/policies/simulate` |
| Providers and services | `POST` and `GET /v1/providers`, `POST /v1/providers/:providerId/services`, `GET /v1/services`, `POST /v1/services/:serviceId/quote`, `PATCH /v1/services/:serviceId`, `POST …/pause`, `…/resume`, `GET …/history` |
| Preflight | `POST /v1/preflight`, `GET /v1/preflight/decision-counts` |
| Approvals | `GET /v1/approvals`, `GET /v1/approvals/:id`, `GET /v1/approvals/:id/signing-payload`, `POST /v1/approvals/:id/approve`, `POST /v1/approvals/:id/reject` |
| Payments | `POST /v1/payments/settle`, `GET /v1/payments/transactions`, `GET /v1/payments/transactions/:id`, `POST /v1/payments/transactions/:id/reconcile` |
| Receipts and audit | `GET /v1/receipts`, `GET /v1/receipts/:id`, `GET /v1/receipts/by-payment-request/:paymentRequestId`, `GET /v1/audit/timeline/:paymentRequestId` |
| Risk | `GET` and `POST /v1/risk/incidents`, `POST /v1/risk/incidents/:id/clear` |
| Chain sync | `GET /v1/chain-sync/jobs`, `POST /v1/chain-sync/jobs/:id/retry` |
| Ops | `GET /v1/ops/status` |
| Approval wallets | `POST /v1/me/wallet/challenge`, `POST /v1/me/wallet`, `DELETE /v1/me/wallet` |
| API keys | `POST` and `GET /v1/api-keys`, `DELETE /v1/api-keys/:id` |
| Webhooks | `POST` and `GET /v1/webhooks`, `DELETE /v1/webhooks/:id`, `POST /v1/webhooks/:id/test` |
| Health and dev | `GET /health/live`, `GET /health/ready`, `POST /v1/dev/bootstrap`, `POST /v1/dev/claim-demo-workspace` |

The OpenAPI document (`openapi/openapi.json`) is the full contract. Export it with `npm run openapi:export`.

## Source layout

| Path | Contents |
| --- | --- |
| `src/app/` | Configuration and environment validation, error codes, HTTP setup, observability |
| `src/modules/` | One folder per domain (see the table below) |
| `src/infrastructure/` | Adapters: `auth`, `blockchain` (ethers and Protocol V2 ABIs), `database` (Prisma), `email` (Mailgun), `queue` (BullMQ), `redis`, `x402` |
| `src/workers/` | Background jobs |
| `src/scripts/` | Operator scripts, compiled to `dist/scripts/` |
| `test/` | End-to-end specs, plus `test/db` for database tests |
| `prisma/` | Schema and migrations |

| Module | Responsibility |
| --- | --- |
| `account` | `GET /v1/me` |
| `agent-vaults` | On-chain vault view for an agent |
| `agents` | Agent lifecycle: create, update, pause, resume, revoke |
| `api-keys` | Workspace API keys |
| `approvals` | Review queue, EIP-712 signing payloads, approve and reject |
| `audit` | Payment timeline |
| `chain-sync` | Registry sync jobs and retries |
| `dev` | Local demo bootstrap |
| `health` | Liveness and readiness |
| `identity` | Bearer and OIDC authentication, workspace context, permissions, rate limits |
| `memberships` | Workspaces, members and invitations |
| `ops` | Workspace operational status |
| `payments` | Settlement, transactions and reconciliation |
| `policies` | Versioned policies and simulation |
| `preflight` | Decisions (`ALLOW` / `REVIEW` / `BLOCK`) and decision counts |
| `providers` | Providers and their services (`payTo`) |
| `receipts` | Receipts and evidence |
| `risk` | Risk incidents |
| `wallets` | Approval wallet linking (EIP-4361 challenge) |
| `webhooks` | Outbound signed webhooks |
| `services`, `trust`, `transactions` | Placeholders with no code yet. Services are served from `providers`, and the transaction ledger from `payments`. |

Mature modules may use `domain/`, `application/`, `ports/`, `infrastructure/` and `presentation/` folders. Do not create a layer before it is useful.

## Configuration

Use `.env.example` as the reference, and `src/app/config/validate-env.ts` as the source of truth. Keep real values out of git.

| Group | Variables |
| --- | --- |
| Core | `NODE_ENV`, `PORT`, `DATABASE_URL`, `REDIS_URL`, `LOG_LEVEL`, `OTEL_ENABLED` |
| Auth | `JWT_ISSUER`, `JWT_AUDIENCE` |
| Rate limits | `RATE_LIMIT_READS_PER_MINUTE`, `RATE_LIMIT_WRITES_PER_MINUTE` |
| Chain | `CHAIN_ADAPTER`, `BLOCKCHAIN_RPC_URL`, `CHAIN_ID`, `AEGORA_DEPLOYMENT_MANIFEST_PATH`, `AEGORA_REGISTRY_ADDRESS`, `AEGORA_PAYMENT_MANAGER_ADDRESS`, `AEGORA_V2_DEPLOYMENT_BLOCK` |
| Signing keys | `OPERATOR_PRIVATE_KEY`, `SETTLEMENT_SIGNER_PRIVATE_KEY`, `REGISTRAR_PRIVATE_KEY`, `PAYMENT_AUTHORIZER_PRIVATE_KEY`, `FUND_MANAGER_PRIVATE_KEY`, `EVIDENCE_REGISTRAR_PRIVATE_KEY`, `EVIDENCE_ANCHOR_PRIVATE_KEY`, `PAYMENT_SIGNER_PRIVATE_KEY` |
| Payments | `PAYMENT_ADAPTER`, `PAYMENT_MANAGER_MODE`, `PAYMENT_SIGNER_MODE`, `X402_FACILITATOR_URL`, `AEGORA_PAYTO_MAP`, `AEGORA_ASSET_ADDRESS_MAP` |
| Evidence | `EVIDENCE_ANCHOR_MODE` |
| Auto-funding | `AEGORA_V2_AUTO_FUND_MAX_BASE_UNITS` |
| Invitations | `INVITE_EMAIL_ADAPTER`, `INVITE_EMAIL_FROM`, `CONSOLE_BASE_URL`, `MAILGUN_REGION`, `MAILGUN_DOMAIN`, `MAILGUN_API_KEY` |
| Webhooks | `WEBHOOK_SECRET_ENCRYPTION_KEY` |

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run start:dev` | API in watch mode |
| `npm run build` | Prisma generate, then Nest build |
| `npm run format:check`, `npm run lint`, `npm run typecheck` | Formatting, oxlint and TypeScript |
| `npm run test:ci` | Unit tests |
| `npm run test:e2e` | End-to-end tests |
| `npm run test:db` | Database-backed tests (needs PostgreSQL) |
| `npm run test:integration` | Blockchain integration test (needs a local chain) |
| `npm run test:sdk` | Agent SDK tests |
| `npm run verify` | Formatting, lint, typecheck, unit, e2e and build |
| `npm run prisma:migrate:deploy` | Apply migrations |
| `npm run openapi:export` | Write `openapi/openapi.json` |
| `npm run demo:smoke` | API smoke flow (API must be running) |
| `npm run demo:smoke:chain` | Smoke flow with on-chain evidence |
| `npm run demo:prompt-injection` | Prompt-injection demo |
| `npm run chain:setup` | Local chain setup for one payment request |
| `npm run demo:env:anvil`, `demo:env:hardhat`, `demo:env:hardhat:pm` | Apply local chain environment |

## Read first

1. [`aegora-docs`](https://github.com/bcd-Aegora/aegora-docs): PRD, architecture and ADRs
2. `AGENTS.md`
3. [`docs/ARCHITECTURE_LOCAL.md`](docs/ARCHITECTURE_LOCAL.md)
4. `ROLE_A_SCOPE.md`
5. `README_ENGINEERING.md`
