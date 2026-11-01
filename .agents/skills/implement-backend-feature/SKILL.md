---
name: implement-backend-feature
description: Implement a bounded Aegora backend issue while preserving module boundaries, API contracts, migrations, tests and financial security invariants.
---

# Implement Backend Feature

1. Read `AGENTS.md`, `PRD.md`, relevant ADRs and existing tests.
2. Restate acceptance criteria.
3. Identify owning module and external ports.
4. List expected file changes.
5. Implement the smallest complete vertical slice.
6. Add/update:
   - unit/application/integration tests;
   - migration when needed;
   - OpenAPI when needed;
   - docs/ADR when behavior/architecture changes.
7. Run formatter, lint, typecheck, tests and build.
8. Inspect final diff for:
   - unrelated edits;
   - cross-module private imports;
   - missing authorization;
   - non-idempotent payment paths;
   - secret logging;
   - missing failure handling.
9. Summarize behavior and residual risks.
