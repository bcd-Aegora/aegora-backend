# Role A — Architecture, Policy and Backend Integration Lead

## Mission

Role A makes Aegora behave as **one coherent system** and owns the governance decision path plus the interfaces between major modules.

## Features you own

### Agent lifecycle
- create/list/get/update agent;
- pause agent;
- revoke agent;
- wallet association;
- valid state transitions.

### Policy lifecycle
- create policy;
- validate policy;
- immutable policy versioning;
- activate/supersede/expire;
- retrieve history;
- canonical policy hash.

### Deterministic policy engine
Rules for:
- agent state;
- policy validity;
- asset/network;
- provider allow/deny;
- service category;
- per-transaction amount;
- daily/monthly budget;
- velocity;
- approval threshold;
- risk/trust escalation inputs.

Output:
- `ALLOW`
- `REVIEW`
- `BLOCK`
- typed reason codes
- policy version
- decision timestamp

### Preflight orchestration
Own `POST /v1/preflight`:

1. authenticate;
2. validate/normalize;
3. idempotency check;
4. load agent;
5. load policy snapshot;
6. get provider/trust evidence;
7. get risk snapshot;
8. evaluate policy;
9. persist decision;
10. create approval if REVIEW;
11. return typed result;
12. emit audit/observability event.

### Shared backend standards
- API response/error convention;
- DTO/schema validation;
- domain error mapping;
- correlation IDs;
- transaction boundaries;
- migration standard;
- OpenAPI standard.

### Integration ownership
Define contracts between:
- frontend and backend;
- backend and contracts;
- backend and payment adapter;
- backend and risk;
- backend and trust;
- workers and database.

You coordinate integration; you do not have to implement every teammate's module.

## Minimum endpoints

- `POST /v1/agents`
- `GET /v1/agents`
- `GET /v1/agents/:id`
- `PATCH /v1/agents/:id`
- `POST /v1/agents/:id/pause`
- `POST /v1/agents/:id/revoke`
- `POST /v1/agents/:id/policies`
- `GET /v1/agents/:id/policies`
- `GET /v1/policies/:id`
- `POST /v1/preflight`

## Data you primarily own

- `workspaces`
- `workspace_memberships`
- `agents`
- wallet metadata
- `policies`
- `policy_decisions`
- audit-event conventions

Never store raw private keys.

## Completion checklist

- [ ] agent state machine enforced
- [ ] policies immutable/versioned
- [ ] policy engine deterministic
- [ ] reason codes typed
- [ ] preflight idempotent
- [ ] cross-workspace access prevented
- [ ] migrations reproducible
- [ ] OpenAPI matches implementation
- [ ] tests cover boundaries and rejection cases
- [ ] correlation IDs included
- [ ] module internals are not imported across boundaries
