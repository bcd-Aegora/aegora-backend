---
name: database-migration-review
description: Review Aegora PostgreSQL migrations for backwards compatibility, financial consistency, access control, data retention, rollback and seed safety.
---

# Database Migration Review

1. Compare migration to canonical data model and active application query shapes.
2. Check transaction safety, nullable/default transitions, index creation and foreign keys.
3. Check workspace isolation and history immutability.
4. Verify no private signing keys or bearer tokens are introduced.
5. Identify backfill requirements and down/rollback/recovery strategy.
6. Request migration integration test and data fixture cases.
7. Flag destructive changes as High/Critical unless explicitly approved.
8. Return findings; do not execute on production databases.
