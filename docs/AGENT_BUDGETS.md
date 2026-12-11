# Agent budgets and where the money comes from

How an agent's spending is limited, where the USDC it pays with comes from, and what happens when the two disagree. This describes `PAYMENT_MANAGER_MODE=rpc-v2` on Base Sepolia (testnet USDC, no real money).

## The short version

- The **policy** decides how much an agent may spend. It is checked **off chain**, at preflight.
- The **vault** (`AegoraSpendVault`) holds the USDC the agent actually pays with. It is checked **on chain**, at settlement.
- The **Fund Manager wallet** fills each agent's vault with testnet USDC, automatically, up to the policy's daily budget. The cap `AEGORA_V2_AUTO_FUND_MAX_BASE_UNITS` sets the most it will deposit for one agent.
- A payment settles only if **both** say yes: the policy allows it, and the vault holds enough.

## 1. The policy: what the agent is allowed to spend

Each agent has one active policy. The money fields are integers in base units: USDC has 6 decimals, so `1000000` = 1 USDC.

| Field | Meaning | Preflight result when exceeded |
|---|---|---|
| `perTransactionMaxBaseUnits` | Largest single payment | `BLOCK` (`PER_TX_LIMIT_EXCEEDED`) |
| `dailyBudgetBaseUnits` | Total the agent may spend per UTC day | `BLOCK` (`DAILY_BUDGET_EXCEEDED`) |
| `monthlyBudgetBaseUnits` | Optional total per calendar month | `BLOCK` (`MONTHLY_BUDGET_EXCEEDED`) |
| `approvalThresholdBaseUnits` | Payments above this need a human | `REVIEW` (`APPROVAL_REQUIRED`) |

**How "spent today" is counted:**
- **Settled payments since 00:00 UTC.**
- **Open reservations.** Every `ALLOW` or `REVIEW` reserves its amount at preflight, atomically in the database, so two concurrent preflights cannot both use the last of the budget. A reservation becomes spent when the payment settles. It is released when the payment fails or is rejected. If nobody settles it within the settlement window, it lapses.

A preflight is only a decision. No money moves until someone settles it:
- **ALLOW:** settle within **15 minutes** (`DECISION_STALE` after that).
- **REVIEW:** settle within **60 minutes** of the approver fetching the signing payload. The signature covers that expiry.

## 2. The chain: what the agent is able to spend

When a policy is published, chain-sync writes it to the on-chain Registry, so the contracts enforce the same limits even if the backend were wrong:

| On chain | Set from | Enforced by |
|---|---|---|
| Agent asset **hard limit** | `perTransactionMaxBaseUnits` | PaymentManager: refuses any larger payment |
| Agent asset **autonomous limit** | the smaller of `approvalThresholdBaseUnits` and the hard limit | PaymentManager: larger payments need approver signatures |
| Policy hash and version | the published policy | PaymentManager: the authorization must name the current policy |
| Vault **daily limit** | `dailyBudgetBaseUnits` | Vault: refuses spending past it in a day |
| Vault **balance** | whatever was deposited | Vault: cannot pay more than it holds |

The first three are written by the **Registrar** wallet. The vault daily limit and the deposits are written by the **Fund Manager** wallet (see 3).

## 3. Where the USDC comes from

Each agent has its own balance inside the shared `AegoraSpendVault`. Nobody can spend it except through an authorized payment to a registered provider. It is filled from the **Fund Manager wallet**, the address of `FUND_MANAGER_PRIVATE_KEY`.

### Automatic funding (testnets)

It is on when `PAYMENT_MANAGER_MODE=rpc-v2` and `FUND_MANAGER_PRIVATE_KEY` is set. `validateEnv` allows it only on Base Sepolia (84532) or local Anvil (31337).

**When it runs:**
1. **When a policy is published** for the agent. This is not when the agent is created: an agent without an active policy gets nothing.
2. **After every settled payment,** a refill is queued for that agent.

**What it does,** for each asset the policy allows:

```
target  = min(policy daily budget, AEGORA_V2_AUTO_FUND_MAX_BASE_UNITS)
deposit = target - current vault balance   (nothing if already at or above target)
daily limit on the vault = policy daily budget
```

It is a **top-up, not a grant**: the vault is brought back up to the target, never beyond it.

| Daily budget | Cap | Vault holds | Vault daily limit |
|---|---|---|---|
| 5 USDC | 10 USDC | 5 USDC | 5 USDC |
| 50 USDC | 10 USDC | **10 USDC** | 50 USDC |
| 50 USDC | 100 USDC | 50 USDC | 50 USDC |

**The cap is a safety ceiling,** not the budget. It stops one policy with a huge budget, or a typo, from draining the shared Fund Manager wallet. Set it at least as high as the largest daily budget you use. Otherwise agents are funded below their budget (see 4).

**Also:**
- The tool refuses any single deposit above 100 USDC.
- It refuses to fund an agent that isn't registered on chain, or one that is revoked.

### Funding one agent by hand

`npm run chain:v2-fund-agent` deposits for one agent and sets its daily limit. It's useful when automatic funding is off. See `docs/DEPLOY.md`, "Funding one agent by hand".

### Keeping the Fund Manager wallet topped up

The Fund Manager wallet needs:
- **testnet USDC** to cover the targets of all your agents;
- a little **Base Sepolia ETH** for gas.

If it runs out, the policy's chain-sync job fails with the reason, and the job shows under the failed chain-sync jobs. Keep the float small: `FUND_MANAGER_ROLE` can also withdraw any agent's balance.

## 4. When the budget and the vault disagree

Preflight checks the **policy**; it does not read the vault balance. Settlement is where the chain checks the **vault**. So a payment can be `ALLOW`ed and still fail at settle:

| Situation | Preflight | Settle | Money moved? |
|---|---|---|---|
| Within budget, vault has enough | ALLOW | Settled | Yes |
| Within budget, but more than the vault holds (cap below budget, or the refill hasn't landed yet) | ALLOW | Fails: insufficient vault balance | No |
| Over the per-transaction max or the daily budget | BLOCK | Not possible | No |
| Over the approval threshold | REVIEW | Only after an approver signs in MetaMask | Yes, once approved |
| The vault's on-chain daily limit is already used up, although the backend's count still has room | ALLOW | Fails: daily limit exceeded | No |

A failed settlement is safe. Nothing is paid, the reservation is released, and you can preflight again once the vault has funds. The refill after a payment is asynchronous, so several payments settled back to back can briefly hit the balance limit even within budget.

## 5. Who pays for what (gas)

Each on-chain role is a separate wallet, and each needs a little Base Sepolia ETH:

| Wallet (env) | Does |
|---|---|
| `REGISTRAR_PRIVATE_KEY` | Registers agents, providers, policies, limits and approvers on the Registry |
| `FUND_MANAGER_PRIVATE_KEY` | Deposits USDC into agent vaults; sets vault daily limits |
| `PAYMENT_AUTHORIZER_PRIVATE_KEY` | Authorizes each payment on the PaymentManager |
| `SETTLEMENT_SIGNER_PRIVATE_KEY` | Executes the payment from the vault to the provider |

The **USDC** itself always moves from the agent's vault balance to the service's `payTo` address. The agent never holds a key, and no wallet other than the Fund Manager supplies USDC.

## 6. Life of one payment

1. **Preflight** checks the policy, reserves the amount, and returns `ALLOW`, `REVIEW` or `BLOCK`.
2. **REVIEW only:** an approver with a linked wallet signs the approval in MetaMask, and the backend checks that signature against the on-chain approver list.
3. **Settle** (Developers → Preflight console → Settle now, or `POST /v1/payments/settle`):
   - the backend authorizes on chain, then the vault pays the service's `payTo`;
   - the reservation becomes spent and a receipt is issued.
4. **Refill:** automatic funding tops the vault back up to its target.

## Settings at a glance

| Setting | Where | Example |
|---|---|---|
| Daily budget, per-transaction max, approval threshold | The agent's policy (UI or API) | `5000000` = 5 USDC |
| Funding cap per agent | `AEGORA_V2_AUTO_FUND_MAX_BASE_UNITS` | `100000000` = 100 USDC |
| Turn automatic funding on | `FUND_MANAGER_PRIVATE_KEY` (testnets only) | a key holding `FUND_MANAGER_ROLE` |
