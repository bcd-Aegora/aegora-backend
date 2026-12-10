# Security notes (control plane)

## Production fail-closed

| Control                  | Behavior                                                                                                                                                                                                                                                                                                                                             |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV=production`    | Requires `DATABASE_URL`, `REDIS_URL`, `JWT_ISSUER`, `JWT_AUDIENCE`                                                                                                                                                                                                                                                                                   |
| Token verifier           | Always OIDC when production **or** `JWT_ISSUER` is set — never `Bearer dev`                                                                                                                                                                                                                                                                          |
| Email claim              | Trusted only when the access token carries `email_verified: true` (plain, un-namespaced claim names `email` / `email_verified`). Otherwise the email is dropped, so pending email invites cannot bind. The IdP (e.g. an Auth0 post-login Action) must add both claims to the **access token** — see [`auth0-email-claims.md`](auth0-email-claims.md) |
| `POST /v1/dev/bootstrap` | Returns 403 in production                                                                                                                                                                                                                                                                                                                            |
| `/docs` (Swagger UI)     | Not mounted in production                                                                                                                                                                                                                                                                                                                            |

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
- No WAF / rate limiting / IP allowlists in this service yet (edge/proxy responsibility for now)
- CORS is not configured here; put the browser origin policy on the hosting edge or Next proxy
- OTEL / JSON logs must keep excluding secrets (do not log authorization headers or private keys)

## Related

- Demo smoke: [`DEMO.md`](DEMO.md)
- Human console identity: portable OIDC + JWKS ([`aegora-docs` ADR-0012](https://github.com/bcd-Aegora/aegora-docs/blob/main/adr/0012-authentication-model.md)); local dual UI via `AEGORA_FORCE_DEMO` is frontend-only and never enables `Bearer dev` in production
- Org policy: [`.github` SECURITY](https://github.com/bcd-Aegora/.github/blob/main/SECURITY.md) when published
