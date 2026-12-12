# Vendored Aegora contract ABIs

The contract repository owns the ABI exports. An ABI describes the callable functions, events and errors used by a blockchain client.

| Directory | Source | Backend consumer |
| --- | --- | --- |
| This directory | [Legacy V1 ABI exports](https://github.com/bcd-Aegora/aegora-contracts/tree/main/artifacts-export) | V1 ethers adapter and schema V1 deployment metadata |
| [v2](v2) | [Protocol V2 ABI exports](https://github.com/bcd-Aegora/aegora-contracts/tree/main/artifacts-export/v2) | V2 registry, payment, vault and evidence adapters using a schema V2 deployment manifest |

For V2 changes, run `npm run export:abis` in the contracts checkout after compiling. Copy the V2 ABI JSON files and the export `manifest.json` into `v2/`. That export manifest describes the ABI artifacts. Deployment manifests separately supply network and contract addresses. Keep full bytecode artifacts in the contracts repository.
