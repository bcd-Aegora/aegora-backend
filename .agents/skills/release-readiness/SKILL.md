---
name: release-readiness
description: Check Aegora staging/testnet release readiness from CI, migration, secrets, chain manifests and end-to-end demo evidence. Do not deploy automatically.
---

# Release Readiness

1. Confirm target is staging/sandbox; production is separately authorized.
2. Verify CI checks and git commit SHA.
3. Check migration order, backups/recovery and seed data.
4. Validate deployment manifest, chain/network ID and contract ABI match.
5. Check secrets and least-privileged runtime identities.
6. Check health endpoints, logs, dashboards and rollback.
7. Require E2E ALLOW/REVIEW/BLOCK, duplicate prevention, transaction/receipt evidence.
8. Produce Go/No-Go recommendation with blockers and owners.
9. Never expose secrets or execute deployment without explicit authority.
