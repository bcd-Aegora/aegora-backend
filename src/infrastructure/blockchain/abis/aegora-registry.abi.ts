/** Minimal AegoraRegistry ABI for evidence anchoring. */
export const AEGORA_REGISTRY_ABI = [
  {
    inputs: [
      { internalType: 'bytes32', name: 'evidenceHash', type: 'bytes32' },
    ],
    name: 'anchorEvidence',
    outputs: [],
    stateMutability: 'nonpayable',
    type: 'function',
  },
  {
    inputs: [
      { internalType: 'bytes32', name: 'evidenceHash', type: 'bytes32' },
    ],
    name: 'hasEvidence',
    outputs: [{ internalType: 'bool', name: '', type: 'bool' }],
    stateMutability: 'view',
    type: 'function',
  },
] as const;
