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

## Honesty

- Compose `app` profile is for local reproducibility, not a staging/testnet claim.
- On-chain evidence / PaymentManager still need `EVIDENCE_ANCHOR_MODE=rpc` / `PAYMENT_MANAGER_MODE=rpc` plus registry/manager addresses and keys (see `.env.example`).
- CI `test:e2e` does not prove this image or Postgres migrations.
- Image build must be verified on a host with enough Docker disk; a read-only/full Docker Desktop volume will fail `npm ci` inside BuildKit.

## Related

- [`DEMO.md`](DEMO.md) — smoke + PRD §10 checklist
- [`SECURITY.md`](SECURITY.md) — production fail-closed + residual risks
