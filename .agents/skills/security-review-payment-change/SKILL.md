---
name: security-review-payment-change
description: Review a change affecting Aegora authorization, policy, approvals, wallets, payments or blockchain behavior.
---

# Security Review

Check:
1. authentication and workspace isolation;
2. least privilege;
3. policy bypass paths;
4. REVIEW accidentally becoming ALLOW;
5. replay/duplicate payment risk;
6. amount/recipient substitution;
7. pause/revoke enforcement;
8. approval expiry/reuse;
9. key/secret handling;
10. on-chain sensitive data;
11. transaction state inconsistency;
12. missing negative tests.

Report critical blockers, high/medium findings, required tests and residual risk.
