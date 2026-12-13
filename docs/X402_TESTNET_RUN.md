# x402 URL service: Base Sepolia run

One real payment to a third-party x402 service, made 2026-12-13 23:25 UTC from `main` at
`36685d5`. Testnet USDC only.

## Setup

- Service: `https://api.stablecoingateways.com/v1/fx/rates`, maximum price 5000 base units
- Settings: `PAYMENT_ADAPTER=x402`, `PAYMENT_MANAGER_MODE=inprocess`, `PAYMENT_SIGNER_MODE=env`,
  `BLOCKCHAIN_RPC_URL` for chain 84532
- Run locally on a separate database, signed in with the development bearer token

## Result

| Item | Value |
| --- | --- |
| Quote | 1000 base units (0.001 USDC) on `eip155:84532` |
| Preflight | `ALLOW` |
| Transaction status | `SETTLED` |
| Settlement transaction | [`0x53d53fe1…62232`](https://sepolia.basescan.org/tx/0x53d53fe1ec42693c2e408824de4f48da3c412e8d369f95c68976fea838162232), block 71412369, succeeded |
| Payer | `0x41773AF208C0c604B49DF976764aBDc31342AD14`: 20000000 to 19999000 |
| Recipient | `0x3177FA489523ddF60f293898f7Ee5912576f3d9b`: 422000 to 423000 |
| Delivery | HTTP 200, exchange rates returned |
| Receipt | issued, hash `e802f4de…25636` |

The balances and the `Transfer` of 1000 were read from the chain, not from the service's reply.

## Also checked

- A request for 6000 base units was `BLOCK` (`PER_TX_LIMIT_EXCEEDED`) and settle refused it.
- Settling the paid request a second time did not pay again: the payer's balance did not change.

## Not covered

- Evidence anchoring used the in-process mode, so the receipt is not anchored on chain.
- Failure paths (service rejects the payment, times out, or answers slowly) are covered by
  automated tests only.
- Not run on the deployed server, which is not given a payment signer.
