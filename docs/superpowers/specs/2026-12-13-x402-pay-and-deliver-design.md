# x402 pay and deliver (part 1)

Date: 2026-12-13
Status: Approved design (2026-12-14), not yet implemented

## Problem

An agent cannot buy anything from a real x402 service through Aegora:

- Aegora never calls the service. `X402SandboxPaymentAdapter` builds its own payment
  requirement (`aegora://payments/...`) and sends it to a facilitator, so no data comes back.
- That requirement has `extra: {}`. The EVM exact scheme in `@x402/evm` throws without the
  token's `name` and `version`, so real signing fails. Tests replace the signer with a double.
- `PaidService` has no URL.

## Goal

An agent buys from a third-party x402 service on Base Sepolia: Aegora checks the request
against policy, pays in test USDC, returns the service's response and issues a receipt.

## Roadmap

1. **Pay and deliver** (this spec). The wallet is funded by hand from a test faucet.
2. **Vault top-up.** SpendVault refills a small wallet per agent.
3. **Marketplace import** from the x402 discovery catalog, with a pending and approve step.
4. **Named parameters.** Owner or Admin lists which query parameters a service accepts, and
   the agent fills in the values.

## Scope

In:

- Services with an endpoint URL, registered by hand
- `GET` requests to the registered URL
- Base Sepolia (`eip155:84532`) and USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e` only
- x402 version 2, `exact` scheme, EIP-3009

Out: real money, agent-supplied query parameters or request bodies, vault top-up, per-agent
wallets, marketplace import, KMS signing, the frontend, and changes to the `verified` flag.

## What enforces the limits in part 1

Only the backend. The wallet holds the key, and no contract limits what it signs. The loss
from a leaked key or a backend bug is bounded by the wallet balance. Keep it small (a few
test USDC) and never use the key for real funds. Part 2 adds the on-chain daily limit on
what reaches the wallet.

This differs from ADR-0010, which gates the signer on the on-chain PaymentManager. Propose a
new ADR in `aegora-docs` before implementation. The new path does not require
`AEGORA_PAYMENT_MANAGER_ADDRESS`; the current adapter only checks that it is set.

## Who can register a URL service

Only Owner and Admin. Developers keep `providers:write` and can still register services
without a URL.

- Add a permission, `providers:write-url-service`, granted to Owner and Admin only. It is not
  grantable to API keys.
- It is required to create a service with `endpointUrl` and to resume one, since both make a
  URL payable. Pausing needs only `providers:write`, so anyone who can stop payments today
  still can.
- The server enforces it. A refused request creates nothing.

## Data model

One incremental migration. Existing rows are unaffected.

`PaidService`, new nullable columns, both set or both null:

- `endpoint_url`: https URL
- `max_price_base_units`: highest price this service may charge

Both are set at creation and cannot be edited. To change either, pause the service and
register a new one. When `endpoint_url` is set, `network` must be `eip155:84532`.

New table `x402_attempts`, one row per payment request:

- `payment_request_id` (unique), `payer_address`, `nonce`, `valid_before`, `created_at`
- `http_status`, `content_type`, `response_body` (at most 256 KB), `response_hash`,
  `settlement_tx`

The signature is not stored, since anyone holding it can submit the transfer.

## Flow

### 1. Quote

`POST /v1/services/{serviceId}/quote`, same permission as preflight.

Aegora calls the URL, expects `402`, picks the option that passes every check below and
returns `amountBaseUnits`, `asset`, `network` and `payTo`. Nothing is signed or stored.
`asset` is `USDC`.

### 2. Preflight and approval

Unchanged. The agent sends the quoted amount. `BLOCK` never pays; `REVIEW` needs approval.

### 3. Settle

`POST` settle is the existing endpoint. All current checks run first (decision, approval,
live policy and agent state, recipient unchanged, budget reservation, authorization).

For a service with a URL, these are also checked **before** the budget is claimed or anything
is authorized, so a refusal leaves the payment request unused:

- the path table below allows this configuration, and an RPC URL for Base Sepolia is set
- the service and its provider are `ACTIVE`
- the request's `asset` is `USDC` and its `network` is `eip155:84532`. Without this, a
  request judged as one asset could be paid in another.

Then:

1. Call the URL and read the `402`. Any other status, including a free `200`, ends as
   `FAILED` with nothing signed.
2. Check the offered option. Any failure ends as `FAILED` with nothing signed:
   - scheme `exact`, network `eip155:84532`, asset equal to the USDC address above
   - EIP-3009 transfer (not Permit2), token `name` `USDC` and `version` `2`
   - `payTo` equal to the registered `payTo`
   - `amount` equal to the preflighted amount and not above `max_price_base_units`
   - `maxTimeoutSeconds` not above 600
3. Sign that exact option, including its `extra` fields.
4. Claim the attempt: insert the `x402_attempts` row with `payer_address`, `nonce` and
   `valid_before`. Send only if this insert succeeds.
5. Call the URL again with the payment header.
6. Decide the two results separately (below).

**One sender per payment request.** `markSubmitted` is not conditional today, so two
concurrent settles can both reach the adapter. The unique attempt row lets only one send.
The other returns `UNKNOWN`, never `FAILED`, so it cannot release the budget while the first
is paying.

The service settles the transfer through its own facilitator. `X402_FACILITATOR_URL` is not
used on this path.

## Payment result and delivery result

**Payment** is decided by the chain, not by what the service says:

| USDC `authorizationState(payer, nonce)` | Result |
|---|---|
| Used | `SETTLED` |
| Unused, block time past `valid_before` | `FAILED` |
| Unused and still valid, or the chain cannot be read | `UNCERTAIN` |

Once the signed header has been sent, an error or timeout is never `FAILED` by itself: the
service can still submit the transfer until `valid_before`.

After sending, settle checks the chain for up to 30 seconds before answering, because a
transfer the service has just submitted may not be in a block yet.

**Reconcile during a running settle.** A missing attempt row does not prove nothing was
sent: settle may be about to send. Reconcile first inserts a closed attempt row (no nonce).
Only if that insert succeeds is the result `FAILED`, and settle can then no longer claim the
attempt. If a row with a nonce exists, the table above decides.

When the transfer is confirmed but the service gave no transaction hash, the settlement
reference is `x402-nonce:<nonce>`.

`UNCERTAIN` keeps the budget reserved and is finished by the existing
`POST /v1/payments/transactions/{id}/reconcile`, which reads the same state and never pays.

**Delivery** is stored whenever a response arrives. A body over 256 KB or one that is not
text or JSON is not stored; the delivery records the reason and the hash of what was read. A payment can be `SETTLED` with a failed
delivery. Aegora records that and does not pay again.

`GET /v1/payments/transactions/{id}/delivery` (needs `payments:read`, same workspace) returns
the stored status, content type and body. An API key bound to one agent gets `404` for
another agent's transaction, as settle does today. It works while the payment is
`UNCERTAIN`. Quote accepts API keys. A repeated settle returns the existing
transaction and sends no request.

## Choosing the payment path

| Service | `PAYMENT_MANAGER_MODE` | `PAYMENT_ADAPTER` | Result |
|---|---|---|---|
| No URL | any | any | As today |
| Has URL | `inprocess` | `x402` | This flow |
| Has URL | `inprocess` | `stub` | Refused |
| Has URL | `rpc`, `rpc-v2` | any | Refused until part 2 |

Whether a service has a URL is read regardless of its status, so a paused URL service is
refused and never falls back to another path.

The rule that rejects x402 together with vault modes stays unchanged in part 1.

Services without a URL keep today's reconcile answer (`PAYMENT_RECONCILIATION_UNAVAILABLE`
on the stub and x402 adapters).

For services without a URL on the x402 adapter, also add the USDC `name` and `version` to
`extra` so that signing can work.

## Security

- Service URLs: https only, no credentials, no redirects, private and metadata addresses
  blocked, DNS result checked at connection time. Move the webhook address checks into
  shared infrastructure and use them for both. Loopback over http is allowed outside
  production for the test server.
- Outbound calls have a timeout and a response size cap.
- The response body is untrusted data. It is never executed or logged, and the API returns
  it as a string inside JSON.
- The private key stays in `PAYMENT_SIGNER_PRIVATE_KEY` and never reaches the database or logs.

## Code layout

- `providers`: the two new fields and their validation
- `payments`: a port for calling a paid service, a port for reading authorization state, an
  x402 adapter for each, the attempt repository and the path selection
- `infrastructure`: the shared outbound URL guard
- `openapi/openapi.json`: new fields and the two new endpoints

`PaymentsService` needs two changes: the checks before the budget claim, and nothing else
in its decision or authorization logic. `PaymentPort` may need a wider outcome query so that
reconcile can tell which path a transaction used.

## Tests

Against a local fake x402 server and a fake chain reader:

- Success: `SETTLED`, body stored, one receipt
- Changed `payTo`, wrong network (including a mainnet option listed first), wrong asset,
  price changed or above the limit: nothing signed
- `BLOCK`, or `REVIEW` without approval: no outbound request
- Timeout after sending: `UNCERTAIN`, then reconcile to `SETTLED` and to `FAILED`
- Service claims success but the nonce is unused: not `SETTLED`
- Concurrent or repeated settle: one signature sent, and the loser releases no budget
- Reconcile while settle is between signing and sending: never both `FAILED` and sent
- Preflight asset other than `USDC`, paused URL service, vault mode: refused before
  authorization
- Agent-bound API key cannot read another agent's delivery
- Developer and API key cannot create or resume a URL service; Developer can still create a
  service without a URL and pause a URL service
- Private address or redirect: refused
- Services without a URL behave as before in every mode

One manual run on Base Sepolia against a third-party service, with the transaction hash
recorded in `docs/`. CI does not depend on any third party.

## Done when

- The tests above and `scripts/verify.sh` pass
- The migration applies to an existing database
- The manual testnet run returns real data and its transfer is visible on Base Sepolia
