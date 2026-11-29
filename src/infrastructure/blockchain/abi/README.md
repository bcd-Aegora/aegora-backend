# Vendored Aegora contract ABIs

Source: `aegora-contracts/artifacts-export/*.abi.json`.

Refreshed 2026-11-27. These ABI-only files match deployment manifest
`schemaVersion: 1` and the current `AegoraRegistry`, `AegoraPaymentManager`,
`AegoraSpendVault`, and `MockERC20` contract interfaces.

Refresh after contract interface changes by running `npm run export:abis` in `aegora-contracts`, then copying:

- `AegoraRegistry.abi.json`
- `AegoraPaymentManager.abi.json`
- `AegoraSpendVault.abi.json`
- `MockERC20.abi.json`

into this directory. Do not copy full bytecode artifacts; keep only ABI-only files here.
