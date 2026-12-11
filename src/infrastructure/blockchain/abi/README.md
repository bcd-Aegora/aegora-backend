# Vendored Aegora contract ABIs

Source: `aegora-contracts/artifacts-export/v2/*.abi.json`.

These ABI-only files match the Protocol V2 `AegoraRegistry`,
`AegoraPaymentManager`, `AegoraSpendVault`, and `AegoraEvidenceRegistry`
interfaces. Keep them synchronized with the V2 deployment manifest.

Refresh after contract interface changes by running `npm run export:abis` in
`aegora-contracts`, then copy those four ABI files into this directory. Do not
copy full bytecode artifacts; keep only ABI-only files here.
