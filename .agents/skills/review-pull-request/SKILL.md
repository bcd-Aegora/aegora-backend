---
name: review-pull-request
description: Independently review an Aegora PR or local diff against acceptance criteria, repo instructions and security invariants. Use for pre-push or PR review, not as merge approval.
---

# Independent PR Review

1. Read the issue/acceptance criteria and relevant repository instructions.
2. Inspect changed filenames **before** diff: investigate test, CI, auth, dependency, schema and contract changes first.
3. Review the full diff, searching existing code for duplicate helper logic and incorrect cross-module imports.
4. Report defects with file/line, risk, concrete scenario and suggested test.
5. Check broken authorization, policy version drift, amount/payee substitution, replay, approval reuse, secret logging and unsafe error handling where relevant.
6. Verify CI/test commands actually ran; do not trust summary claims.
7. **Do not automatically edit files or approve/merge.** Return Critical/High/Medium/Low findings and evidence gaps.
8. If no findings, state residual uncertainty; never certify correctness from appearance alone.
