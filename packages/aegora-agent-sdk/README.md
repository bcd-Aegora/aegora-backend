# `@aegora/agent-sdk`

Thin TypeScript client for Aegora agent integrators (PRD F15).

## What it does

- Builds and sends `POST /v1/preflight`
- Settles **only** after `ALLOW` via `runGuardedPaymentIntent`
- Typed API errors and reason-code constants
- Idempotency helpers (`newIdempotencyKey`, `shouldRotateKey`)
- `safeForPrompt(...)` to redact bearer tokens / private-key shaped fields before LLM context

## What it does **not** do

- Does not decide policy (backend is authoritative)
- Does not accept or log signing keys — settlement signing stays on the server (`PAYMENT_ADAPTER` / `PAYMENT_SIGNER_*`)
- Does not claim on-chain payment when the server runs the stub adapter

## Install (local path)

```bash
npm install ../aegora-backend/packages/aegora-agent-sdk
# or from this package after build:
npm run build
```

## Quick example

```ts
import {
  AegoraClient,
  DEMO_DEFAULTS,
  newIdempotencyKey,
  runGuardedPaymentIntent,
} from '@aegora/agent-sdk';

const client = new AegoraClient({
  baseUrl: 'http://localhost:4000',
  // Local API bearer for an agent integrator. Not the human console session.
  // The console uses a signed demo cookie or OIDC and never shares this token.
  token: 'dev',
  workspaceId: DEMO_DEFAULTS.workspaceId,
});

const result = await runGuardedPaymentIntent(client, {
  agentId: 'agt_…',
  providerId: 'prov_demo',
  amountBaseUnits: '50000',
  asset: DEMO_DEFAULTS.asset,
  network: DEMO_DEFAULTS.network,
  orderId: 'order-1042',
  idempotencyKey: newIdempotencyKey(),
});

if (result.preflight.decision === 'ALLOW' && result.settled) {
  console.log('settled', result.transaction?.id);
} else {
  console.log(result.preflight.decision, result.preflight.reasonCodes);
}
```

## Repeat purchases

`idempotencyKey` identifies one request: reuse it only to retry that request. `orderId` identifies the purchase. Send it whenever you have one.

| Request | When the server answers `DUPLICATE_REQUEST` |
| --- | --- |
| With `orderId` | The same agent, provider and order ID has been paid, may have been paid, or can still be paid. A failed, blocked, rejected or expired attempt does not count. |
| Without `orderId` | An identical request can still be paid, or was paid (or is unresolved) in the last 24 hours. |

## Honesty

The default backend uses `PAYMENT_ADAPTER=stub` and simulates settlement. A successful SDK result reflects the backend's selected mode. See the [backend payment modes](../../README.md#payment-lifecycle) for Protocol V2, legacy V1 and x402 configuration.
