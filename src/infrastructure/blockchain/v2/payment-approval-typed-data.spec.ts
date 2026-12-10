import { ethers } from 'ethers';
import {
  PAYMENT_APPROVAL_TYPE_STRING,
  paymentApprovalDigest,
  paymentApprovalDomain,
  type PaymentApprovalMessage,
} from './payment-approval-typed-data';

/**
 * Vector generated from the contracts repo (`AegoraPaymentManager.hashPaymentApproval`, Foundry,
 * v2.0.0-rc2 sources, unchanged). Regenerate it with the same inputs if the typehash ever changes.
 */
const VECTOR = {
  chainId: 31337,
  paymentManager: '0x5615dEB798BB3E4dFa0139dFa1b3D433Cc23b72f',
  typehash:
    '0x9e2add51020fd4383785c0fc708c53ae4e73b08854bb11a94b7532d05e84d709',
  digest: '0x3646ed436d46106c23a5c4bde4fe30d28a56777d1693f85eb7319b25715929d7',
  approver: '0x4C9f6544283B96C0F741EaaA0772f51caD8Cc8E6',
  signature: {
    v: 28,
    r: '0x766cbab09ae753fa12b87324d7187f873a4bb44b95d44d3d78cd9723dda4ffe7',
    s: '0x613e34135784a5632d777a21017ca4f1b6106847a44b819bf54e5bab4ccce1f3',
  },
} as const;

const MESSAGE: PaymentApprovalMessage = {
  paymentId: `0x${'11'.repeat(32)}`,
  workspaceId: `0x${'22'.repeat(32)}`,
  agentId: `0x${'33'.repeat(32)}`,
  providerId: `0x${'44'.repeat(32)}`,
  payTo: '0x00000000000000000000000000000000000000a1',
  asset: '0x00000000000000000000000000000000000000b2',
  amountBaseUnits: 1_000_000n,
  policyHash: `0x${'55'.repeat(32)}`,
  policyVersion: 1n,
  requestFingerprint: `0x${'66'.repeat(32)}`,
  hook: ethers.ZeroAddress,
  hookDataHash: ethers.ZeroHash,
  expiresAt: 1_900_000_000n,
};

describe('PaymentApproval EIP-712 encoding', () => {
  it('uses the locked type string that hashes to the contract typehash', () => {
    expect(
      ethers.keccak256(ethers.toUtf8Bytes(PAYMENT_APPROVAL_TYPE_STRING)),
    ).toBe(VECTOR.typehash);
  });

  it('builds the same domain separator inputs as the contract EIP712 base', () => {
    const domain = paymentApprovalDomain(VECTOR.chainId, VECTOR.paymentManager);
    expect(domain).toEqual({
      name: 'AegoraPaymentManager',
      version: '2',
      chainId: VECTOR.chainId,
      verifyingContract: VECTOR.paymentManager,
    });
  });

  it('computes the same digest as hashPaymentApproval on chain', () => {
    const domain = paymentApprovalDomain(VECTOR.chainId, VECTOR.paymentManager);
    expect(paymentApprovalDigest(domain, MESSAGE)).toBe(VECTOR.digest);
  });

  it('recovers the approver from the contract-produced signature over that digest', () => {
    const recovered = ethers.recoverAddress(VECTOR.digest, {
      r: VECTOR.signature.r,
      s: VECTOR.signature.s,
      v: VECTOR.signature.v,
    });
    expect(recovered).toBe(VECTOR.approver);
  });

  it('changes the digest when any signed field changes', () => {
    const domain = paymentApprovalDomain(VECTOR.chainId, VECTOR.paymentManager);
    const base = paymentApprovalDigest(domain, MESSAGE);
    expect(
      paymentApprovalDigest(domain, {
        ...MESSAGE,
        amountBaseUnits: 1_000_001n,
      }),
    ).not.toBe(base);
    expect(
      paymentApprovalDigest(domain, { ...MESSAGE, policyVersion: 2n }),
    ).not.toBe(base);
  });

  it('binds the digest to the chain and to the manager address', () => {
    const base = paymentApprovalDigest(
      paymentApprovalDomain(VECTOR.chainId, VECTOR.paymentManager),
      MESSAGE,
    );
    expect(
      paymentApprovalDigest(
        paymentApprovalDomain(84532, VECTOR.paymentManager),
        MESSAGE,
      ),
    ).not.toBe(base);
    expect(
      paymentApprovalDigest(
        paymentApprovalDomain(
          VECTOR.chainId,
          '0x0000000000000000000000000000000000000001',
        ),
        MESSAGE,
      ),
    ).not.toBe(base);
  });

  it('documents that approvalRef and requiresApproval are not covered by the signature', () => {
    // Neither field is in the struct, so the digest cannot change with them. The signing
    // risk is recorded in the Slice 3 plan.
    expect(PAYMENT_APPROVAL_TYPE_STRING).not.toMatch(
      /approvalRef|requiresApproval/,
    );
  });
});
