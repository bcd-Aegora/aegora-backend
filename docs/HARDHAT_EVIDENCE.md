# Local Hardhat evidence (+ optional on-chain payments)

Closes the PRD §10 “on-chain evidence” gap **locally**, and optionally pays on the same chain with a test token — without claiming testnet or live payments.

## Modes

| Mode | Command | On-chain |
| --- | --- | --- |
| Evidence only (default) | `npm run demo:env:hardhat` | `AegoraRegistry.anchorEvidence`; payments are simulated |
| Evidence + payments | `npm run demo:env:hardhat:pm` | evidence + `PaymentManager.authorize` + `SpendVault.executePayment` (transfers `MockERC20`) |

In the payments mode the settlement reference is the vault transaction hash. `PAYMENT_ADAPTER=stub` is ignored there.

## Prerequisites

- Sibling checkout: `../aegora-contracts` (or set `AEGORA_CONTRACTS_DIR`)
- Contracts Node **20/22** preferred (Hardhat 2 warns on Node 25+)
- Backend already runnable (`docker compose up -d`, migrate, etc.)

## Steps

### 1. Start a persistent local chain

```bash
cd ../aegora-contracts
npm run node:local
```

Leave this running (`http://127.0.0.1:8545`, chainId `31337`).

### 2. Deploy the contracts

```bash
cd ../aegora-contracts
npm run deploy:local
```

Writes `deployments/hardhat-31337.json`. Redeploy after every Hardhat node restart.

### 3. Point the API at the deploy

Evidence only:

```bash
cd ../aegora-backend
npm run demo:env:hardhat
```

Or evidence + payments:

```bash
npm run demo:env:hardhat:pm
```

| Variable | Evidence | + Payments |
| --- | --- | --- |
| `BLOCKCHAIN_RPC_URL` | `http://127.0.0.1:8545` | same |
| `AEGORA_REGISTRY_ADDRESS` / `AEGORA_PAYMENT_MANAGER_ADDRESS` | from manifest | same |
| `EVIDENCE_ANCHOR_MODE` | `rpc` | `rpc` |
| `EVIDENCE_REGISTRAR_PRIVATE_KEY` | the manifest's registrar (Hardhat #1) | same |
| `PAYMENT_MANAGER_MODE` | `inprocess` | `rpc` |
| `CHAIN_ADAPTER` | `disabled` | `ethers` |
| `AEGORA_DEPLOYMENT_MANIFEST_PATH` | unchanged | the manifest above |
| `OPERATOR_PRIVATE_KEY` | unchanged | Hardhat #1 |
| `SETTLEMENT_SIGNER_PRIVATE_KEY` | unchanged | Hardhat #2 |
| `AEGORA_ASSET_ADDRESS_MAP` | unchanged | `eip155:84532:USDC` → `MockERC20` |
| `PAYMENT_ADAPTER` | `stub` | `stub` (ignored) |

Restart the API (`npm run start:dev`) so ConfigModule reloads.

### 4. Smoke with chain assertion

```bash
npm run demo:smoke:chain
```

Expect ALLOW receipt `anchorStatus=ANCHORED` and `anchorReference` that is **not** `inprocess:…`. With `:pm`, `settlementReference` is a transaction hash.

### Paying one request by hand (`:pm` only)

The app does not yet register agents, providers or policies on chain, or fund the vault. After creating a payment request:

```bash
npm run chain:setup -- <paymentRequestId>
```

Then settle it. The smoke script runs this step itself. See “On-chain payments” in the [README](../README.md) for the `SETTLED` / `FAILED` / `UNCERTAIN` outcomes.

## Honesty

- Hardhat account keys are public — never use them outside local demo.
- With `:pm`, anchoring and payment authorization share account #1, so many payments settled at the same moment can collide on its transaction counter. One at a time is fine.
- Local payments move a test token only. Evidence-only mode makes no chain payment at all.
- `/health/ready` `blockchain_rpc` should report `ok` while the node is up.
- This is **local Hardhat**, not Base Sepolia / production.

## Related

- [`DEMO.md`](DEMO.md) — default inprocess smoke + PRD §10 checklist
- [`DEPLOY.md`](DEPLOY.md) — container path
- Contracts README — ABI export + deploy manifests
