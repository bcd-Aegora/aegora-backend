# Deploy (container)

R5 hardening slice for **how to run the API in a container**. No shared cloud environment is provisioned by this repo ([CLOUD_READINESS](https://github.com/bcd-Aegora/aegora-docs/blob/main/engineering/CLOUD_READINESS.md)).

## Local dependencies only

```bash
docker compose up -d          # postgres + redis
cp .env.example .env
npm install
npx prisma migrate deploy
npm run start:dev
```

## Optional: API in Compose

Builds the multi-stage `Dockerfile`, runs migrate once, then the API:

```bash
docker compose --profile app up --build
```

- Compose `api` sets `NODE_ENV=development` so local `Bearer dev` still works.
- Image default is `NODE_ENV=production` (OIDC JWT required; `/docs` and `/v1/dev/bootstrap` stay off).
- Health: `GET /health/live` (Docker `HEALTHCHECK`) and `GET /health/ready` (postgres + redis required).

Smoke against the container:

```bash
npm run demo:smoke
```

## Production-shaped run (checklist)

| Step | Notes |
| --- | --- |
| Build | `docker build --target runtime -t aegora-backend:local .` |
| Migrate | `docker build --target migrate -t aegora-backend-migrate:local .` then run with `DATABASE_URL` against the target DB (**explicit release step**, not embedded in API `CMD`) |
| Env | `NODE_ENV=production`, `DATABASE_URL`, `REDIS_URL`, `JWT_ISSUER`, `JWT_AUDIENCE` (validated at boot) |
| Secrets | Signer / registrar keys only via secret store — never bake into the image |
| Readiness | Probe `/health/ready` before sending traffic |
| Demo adapters | Leave stub/inprocess **off** any shared staging claim of “live payments/chain” unless RPC + addresses + keys are set |

## Protocol V2 on the VPS (Base Sepolia testnet)

`docker-compose.prod.yml` passes the V2 settings through but leaves them empty, so the stack stays on the stub/in-process defaults until `.env.production` selects a V2 mode.

1. Deploy and verify the contracts per `aegora-contracts/docs/BASE_SEPOLIA_DEPLOY.md`, and commit `deployments/baseSepolia-84532.json` there.
2. Copy that manifest to the VPS: `$VPS_APP_DIR/deployments/baseSepolia-84532.json`. The API mounts `$VPS_APP_DIR/deployments` read-only at `/app/deployments`. CD never writes this directory.
3. Add to `$VPS_APP_DIR/.env.production` (keys from the deploy's role accounts; never commit them):

   ```dotenv
   PAYMENT_MANAGER_MODE=rpc-v2
   BLOCKCHAIN_RPC_URL=https://sepolia.base.org
   CHAIN_ID=84532
   AEGORA_DEPLOYMENT_MANIFEST_PATH=/app/deployments/baseSepolia-84532.json
   AEGORA_V2_DEPLOYMENT_BLOCK=<block of the deploy transaction>
   PAYMENT_AUTHORIZER_PRIVATE_KEY=<AUTHORIZER_ROLE account>
   SETTLEMENT_SIGNER_PRIVATE_KEY=<EXECUTOR_ROLE account>
   REGISTRAR_PRIVATE_KEY=<REGISTRAR_ROLE account, funded with Base Sepolia ETH>
   AEGORA_ASSET_ADDRESS_MAP={"eip155:84532:USDC":"0x036CbD53842c5426634e7929541eC2318f3dCF7e"}
   # Optional, for on-chain evidence:
   # EVIDENCE_ANCHOR_MODE=rpc-v2
   # EVIDENCE_ANCHOR_PRIVATE_KEY=<EVIDENCE_ANCHOR_ROLE account>
   ```

   Leave `CHAIN_ADAPTER=disabled`: `ethers` targets Protocol V1 and `validateEnv` rejects the mix. Each key must be distinct; `validateEnv` refuses to start on a missing, malformed or shared key.
4. Redeploy (CD, or `docker compose up -d` in `$VPS_APP_DIR`). At startup the API connects with `REGISTRAR_PRIVATE_KEY` and refuses to start unless the manifest, RPC chain id and contract code check out and the key holds `REGISTRAR_ROLE`. On first payment the payment adapters run the same checks for their own keys, and fail closed otherwise.

**Chain-sync (ADR-0017).** With `PAYMENT_MANAGER_MODE=rpc-v2`, agent, policy and service changes are written to the V2 Registry in the background: agents and providers in their workspace, the policy hash, version and expiry, and per-asset limits (hard = `perTransactionMaxBaseUnits`, autonomous = the approval threshold). Limits go only on assets in `AEGORA_ASSET_ADDRESS_MAP` for `eip155:<CHAIN_ID>`, which governance must have allowed on the Registry. Failed jobs stay in `chain_sync_jobs` with `last_error`.

**When sync fails.**
- A chain error is retried 5 times with backoff, and the job reads `PENDING` meanwhile.
- Reverts that no retry can fix (for example a revoked agent, an asset governance has not allowed, or a registrar key without its role) fail at once.
- A publish that the chain already holds a newer version of becomes `SUPERSEDED`.
- Every failure is logged at error level. A failed pause, revoke or provider status change also logs a line starting `ALERT chain-sync:`; alert on it.
- OWNER and ADMIN members (`chain-sync:manage`) can list jobs that need attention with `GET /v1/chain-sync/jobs`, and retry one after fixing its cause with `POST /v1/chain-sync/jobs/:id/retry`.
- Every minute a sweeper re-dispatches `PENDING` jobs untouched for 5 minutes (lost queue entries).

Settlement checks those jobs before any chain write: `409 CHAIN_SYNC_PENDING` while a required job is queued or retrying, `409 CHAIN_SYNC_FAILED` when one failed or never ran (the message names the job and its error).

**Backfill (once, after first enabling `rpc-v2`).** Agents, active policies and services created before V2 sync are not on the Registry, and settlement refuses them with `CHAIN_SYNC_FAILED … run npm run chain:v2-backfill`. With the API running:

```bash
cd "$VPS_APP_DIR"
docker compose -f docker-compose.prod.yml exec api npm run chain:v2-backfill -- --dry-run   # counts only
docker compose -f docker-compose.prod.yml exec api npm run chain:v2-backfill
```

- The script enqueues jobs, and the API's worker applies them. It registers agents and services first and waits for them, then syncs each one's current status and active policy, and prints a JSON report.
- Revoked agents and services are skipped.
- It exits 1 if any job failed or did not finish within 30 minutes per phase. Fix the cause, then rerun (safe: writes already on chain are no-ops) or use the retry endpoint.
- `--workspace=<id>` limits it to one workspace.
- Each registration, status, policy and limit write is a Base Sepolia transaction paid by the registrar account. Fund it accordingly.

**Funding agent vaults automatically (testnet).** A V2 payment is paid from the agent's balance in `AegoraSpendVault`, within a daily limit that starts at 0. Settlement fails with `InsufficientBalance` or `DailyLimitExceeded` until the agent is funded. To have the API do it for every agent, add to `.env.production`:

```dotenv
FUND_MANAGER_PRIVATE_KEY=<FUND_MANAGER_ROLE account, holding a USDC float and some Base Sepolia ETH>
AEGORA_V2_AUTO_FUND_MAX_BASE_UNITS=10000000   # most one agent is topped up to: 10 USDC
```

- Each policy sync (a new agent's first policy, every policy edit) sets the agent's vault daily limit to the policy's **daily budget**, and tops its balance up to that budget, capped at the maximum.
- Each settled payment queues a refill, so the balance comes back.
- Startup logs `Automatic vault funding on: …`, or an error if the key lacks `FUND_MANAGER_ROLE` (the API still starts; policy syncs then fail and show in `GET /v1/chain-sync/jobs`).
- When the float runs out, policy syncs fail with "holds X USDC, less than the … deposit": send the wallet more testnet USDC and retry the job.
- Allowed only with `CHAIN_ID` 84532 or 31337. `FUND_MANAGER_ROLE` can also withdraw every vault, so keep only a small float in that wallet. Remove the two lines to switch it off.

**Funding one agent by hand (on your machine, not the VPS).** Without automatic funding, run this locally with the agent id from the console. The API never sees this key:

```bash
npm run build
export BLOCKCHAIN_RPC_URL=https://sepolia.base.org CHAIN_ID=84532
export AEGORA_DEPLOYMENT_MANIFEST_PATH=../aegora-contracts/deployments/baseSepolia-84532.json
read -rs V2_FUND_MANAGER_PRIVATE_KEY && export V2_FUND_MANAGER_PRIVATE_KEY   # paste; not echoed or kept in history
npm run chain:v2-fund-agent -- --agent=<agent id> --deposit=5 --daily-limit=5 --dry-run
npm run chain:v2-fund-agent -- --agent=<agent id> --deposit=5 --daily-limit=5
unset V2_FUND_MANAGER_PRIVATE_KEY
```

- Amounts are whole tokens (`5` = 5 USDC, `0.25` = 0.25 USDC); a deposit above 100 is refused as a likely typo.
- The key's wallet needs `FUND_MANAGER_ROLE` on the vault, the USDC to deposit, and a little Base Sepolia ETH.
- It reads everything first and sends nothing if any check fails: agent not on the Registry yet (run the backfill), agent revoked, asset not allowed, vault paused, too little USDC or ETH, or the vault's deposit cap.
- It sends only what is missing (approve, deposit, set daily limit) and prints the transaction links and the balances after.
- It refuses any chain other than 84532 and 31337. `V2_FUND_ASSET` overrides the token (default Base Sepolia USDC).

**Wallet-signed approvals (ADR-0018).** In `rpc-v2`, owners and admins link a wallet under Settings. Wallet and membership changes queue approver registration or removal. Once the wallet is active in the V2 Registry, the console can request the approval signing payload and submit the EIP-712 signature. Settlement uses the stored signature and expiry, and checks that the signer still has approval permission and the same linked wallet.

## Honesty

- Compose `app` profile is for local reproducibility, not a staging/testnet claim.
- On-chain evidence / PaymentManager need an on-chain mode plus manifest and keys: V2 as above, V1 via `EVIDENCE_ANCHOR_MODE=rpc` / `PAYMENT_MANAGER_MODE=rpc` (see `.env.example`).
- CI `test:e2e` does not prove this image or Postgres migrations.
- Image build must be verified on a host with enough Docker disk; a read-only/full Docker Desktop volume will fail `npm ci` inside BuildKit.

## Related

- [`DEMO.md`](DEMO.md) — smoke + PRD §10 checklist
- [`SECURITY.md`](SECURITY.md) — production fail-closed + residual risks
