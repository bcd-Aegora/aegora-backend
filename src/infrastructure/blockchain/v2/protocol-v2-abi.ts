import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { InterfaceAbi } from 'ethers';

/**
 * Protocol V2 ABIs vendored under `abi/v2/` (verified against manifest.json SHA-256 digests
 * by `abi/v2/abi-v2.spec.ts`). Loaded from disk so the ABI bytes are exactly the vendored artifacts.
 */
function loadV2Abi(name: string): InterfaceAbi {
  const file = path.join(__dirname, '..', 'abi', 'v2', `${name}.abi.json`);
  return JSON.parse(readFileSync(file, 'utf8')) as InterfaceAbi;
}

export const REGISTRY_V2_ABI = loadV2Abi('AegoraRegistry');
export const EVIDENCE_REGISTRY_V2_ABI = loadV2Abi('AegoraEvidenceRegistry');
export const PAYMENT_MANAGER_V2_ABI = loadV2Abi('AegoraPaymentManager');
export const SPEND_VAULT_V2_ABI = loadV2Abi('AegoraSpendVault');
