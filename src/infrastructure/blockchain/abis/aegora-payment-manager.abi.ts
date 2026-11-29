/** Minimal AegoraPaymentManager ABI (authorize / consume / isReadyForSettlement). */
export const AEGORA_PAYMENT_MANAGER_ABI = [
  {
    inputs: [
      { internalType: 'bytes32', name: 'paymentId', type: 'bytes32' },
      { internalType: 'bytes32', name: 'agentId', type: 'bytes32' },
      { internalType: 'address', name: 'payTo', type: 'address' },
      { internalType: 'address', name: 'asset', type: 'address' },
      { internalType: 'uint256', name: 'amountBaseUnits', type: 'uint256' },
      { internalType: 'bytes32', name: 'policyHash', type: 'bytes32' },
      { internalType: 'uint64', name: 'policyVersion', type: 'uint64' },
      { internalType: 'bytes32', name: 'approvalRef', type: 'bytes32' },
      { internalType: 'uint64', name: 'expiresAt', type: 'uint64' },
    ],
    name: 'authorize',
    outputs: [],
    stateMutability: 'nonpayable',
    type: 'function',
  },
  {
    inputs: [
      { internalType: 'bytes32', name: 'paymentId', type: 'bytes32' },
      { internalType: 'bytes32', name: 'agentId', type: 'bytes32' },
      { internalType: 'address', name: 'payTo', type: 'address' },
      { internalType: 'address', name: 'asset', type: 'address' },
      { internalType: 'uint256', name: 'amountBaseUnits', type: 'uint256' },
    ],
    name: 'consume',
    outputs: [],
    stateMutability: 'nonpayable',
    type: 'function',
  },
  {
    inputs: [
      { internalType: 'bytes32', name: 'paymentId', type: 'bytes32' },
      { internalType: 'bytes32', name: 'agentId', type: 'bytes32' },
      { internalType: 'address', name: 'payTo', type: 'address' },
      { internalType: 'address', name: 'asset', type: 'address' },
      { internalType: 'uint256', name: 'amountBaseUnits', type: 'uint256' },
    ],
    name: 'isReadyForSettlement',
    outputs: [{ internalType: 'bool', name: '', type: 'bool' }],
    stateMutability: 'view',
    type: 'function',
  },
] as const;
