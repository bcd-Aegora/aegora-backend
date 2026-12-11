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
   # Optional, for on-chain evidence:
   # EVIDENCE_ANCHOR_MODE=rpc-v2
   # EVIDENCE_ANCHOR_PRIVATE_KEY=<EVIDENCE_ANCHOR_ROLE account>
   ```

   Leave `CHAIN_ADAPTER=disabled`: `ethers` targets Protocol V1 and `validateEnv` rejects the mix. Each key must be distinct; `validateEnv` refuses to start on a missing, malformed or shared key.
4. Redeploy (CD, or `docker compose up -d` in `$VPS_APP_DIR`). On first payment the adapters check the manifest chain id, the RPC chain id, contract code, wiring and that each key holds its role, and fail closed otherwise.

**Not covered yet.** The app does not register agents, providers, policies, limits or approvers on the V2 registry, and it does not collect approver signatures. Until it does, the contracts reject settlement for any agent that was not set up on chain by hand, and every `REVIEW` payment (`ApprovalPolicyMissing` / `ApprovalsRequired`).

## Honesty

- Compose `app` profile is for local reproducibility, not a staging/testnet claim.
- On-chain evidence / PaymentManager need an on-chain mode plus manifest and keys: V2 as above, V1 via `EVIDENCE_ANCHOR_MODE=rpc` / `PAYMENT_MANAGER_MODE=rpc` (see `.env.example`).
- CI `test:e2e` does not prove this image or Postgres migrations.
- Image build must be verified on a host with enough Docker disk; a read-only/full Docker Desktop volume will fail `npm ci` inside BuildKit.

## Related

- [`DEMO.md`](DEMO.md) — smoke + PRD §10 checklist
- [`SECURITY.md`](SECURITY.md) — production fail-closed + residual risks
