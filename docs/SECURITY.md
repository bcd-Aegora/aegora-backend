# Security notes (control plane)

## Production fail-closed

| Control | Behavior |
| --- | --- |
| `NODE_ENV=production` | Requires `DATABASE_URL`, `REDIS_URL`, `JWT_ISSUER`, `JWT_AUDIENCE` |
| Token verifier | Always OIDC when production **or** `JWT_ISSUER` is set — never `Bearer dev` |
| Email claim | Trusted only when the access token carries `email_verified: true` (plain, un-namespaced claim names `email` / `email_verified`). Otherwise the email is dropped, so pending email invites cannot bind. The IdP (e.g. an Auth0 post-login Action) must add both claims to the **access token** |
| `GET /v1/me` email status | The access token's `email_verified` is frozen at sign-in. When the token has no verified email, `/v1/me` reads the caller's live profile from the IdP's OIDC userinfo endpoint with the caller's own token, rejects a response whose `sub` differs from the token, and binds invites only to an address userinfo reports as verified. Any IdP failure (timeout, 401, 429, bad body) is a 503 `IDENTITY_PROVIDER_UNAVAILABLE`, never "unverified". Answers are cached per subject for 15s to stay inside the IdP's per-user userinfo rate limit. API keys get 403. Requires the console to request the `openid` scope (Auth0 then issues an access token valid for userinfo; the API must sign with RS256) |
| `POST /v1/dev/bootstrap` | Returns 403 in production |
| `/docs` (Swagger UI) | Not mounted in production |

## What is already enforced

- Bearer auth on non-`@Public()` routes; invalid tokens → 401 without echoing the token
- Workspace RBAC checked in application services (Matrix A), not only in the UI
- Validation pipe whitelists DTO fields
- Correlation id via `x-request-id` (generated if missing)
- Baseline response headers: `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`
- Health ready responses scrub passwords / private-key-shaped hex / raw IPs from probe details
- OpenAPI export contains schemas only — no private keys or env secrets (confirmed scan)

## Residual risks (honest)

- Local `Bearer dev` / `dev:<subject>` is powerful when `JWT_ISSUER` is empty — never expose that mode on a shared network
- Stub settlement and `inprocess` PaymentManager / evidence anchors are **not** payment or chain claims
- Signing keys (`PAYMENT_*_PRIVATE_KEY`, `PAYMENT_SIGNER_PRIVATE_KEY`) must live only in the secret store / env — never in commits, logs, or OpenAPI
- No WAF or IP allowlists in this service yet (edge/proxy responsibility for now)
- HTTP rate limit: 60 requests per minute per workspace, counted per process (in memory). Callers that are not members of the workspace they name are counted against their own user bucket, so a made-up `X-Workspace-Id` gets no fresh allowance. A second replica would have its own counters, so a shared store is needed before scaling out. This is separate from the policy velocity rule (`velocityLimitPerHour`), which is a business limit enforced in the policy engine.
- CORS is not configured here; put the browser origin policy on the hosting edge or Next proxy
- OTEL / JSON logs must keep excluding secrets (do not log authorization headers or private keys)

## Related

- Demo smoke: [`DEMO.md`](DEMO.md)
- Human console identity: portable OIDC + JWKS ([`aegora-docs` ADR-0012](https://github.com/bcd-Aegora/aegora-docs/blob/main/adr/0012-authentication-model.md)); local dual UI via `AEGORA_FORCE_DEMO` is frontend-only and never enables `Bearer dev` in production
- Org policy: [`.github` SECURITY](https://github.com/bcd-Aegora/.github/blob/main/SECURITY.md) when published
