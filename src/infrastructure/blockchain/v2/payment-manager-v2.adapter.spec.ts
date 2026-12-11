import type { Contract } from 'ethers';
import { ethers } from 'ethers';
import { ChainConfigError, ChainRevertError } from '../chain.errors';
import {
  PAYMENT_APPROVAL_TYPES,
  paymentApprovalDigest,
  paymentApprovalDomain,
} from './payment-approval-typed-data';
import {
  PaymentManagerV2Adapter,
  paymentApprovalMessageFor,
  type PaymentManagerV2AuthorizeInput,
} from './payment-manager-v2.adapter';
import { toAgentBytes32, toPaymentBytes32 } from './v2-ids';
import type { ProtocolV2Writer } from './protocol-v2-writer';

const MANAGER = '0x5615dEB798BB3E4dFa0139dFa1b3D433Cc23b72f';
const PAYTO = '0x00000000000000000000000000000000000000a1';
const ASSET = '0x00000000000000000000000000000000000000b2';
const POLICY = `0x${'55'.repeat(32)}`;
const FINGERPRINT = 'ab'.repeat(32);
const APPROVER_HIGH = '0x4C9f6544283B96C0F741EaaA0772f51caD8Cc8E6';
const APPROVER_LOW = '0x00000000000000000000000000000000000000c3';
const SIG = ethers.hexlify(new Uint8Array(65).fill(1));
const CHAIN_ID = 31337;

const BASE: PaymentManagerV2AuthorizeInput = {
  paymentId: 'prq_1',
  workspaceId: 'ws_1',
  agentId: 'agt_1',
  providerId: 'prov_1',
  payTo: PAYTO,
  asset: ASSET,
  amountBaseUnits: 1_000_000n,
  policyHash: POLICY,
  policyVersion: 1n,
  requestFingerprint: FINGERPRINT,
  approvalRef: ethers.ZeroHash,
  expiresAt: 1_900_000_000n,
  requiresApproval: false,
  approvals: [],
};

/** Expected on-chain struct for BASE, built from first principles (not from the adapter). */
function expectedStruct(input: PaymentManagerV2AuthorizeInput) {
  return {
    paymentId: ethers.id(input.paymentId),
    workspaceId: ethers.id(input.workspaceId),
    agentId: ethers.id(input.agentId),
    providerId: ethers.id(input.providerId),
    payTo: ethers.getAddress(input.payTo),
    asset: ethers.getAddress(input.asset),
    amountBaseUnits: input.amountBaseUnits,
    policyHash: input.policyHash,
    policyVersion: input.policyVersion,
    requestFingerprint: `0x${input.requestFingerprint}`,
    approvalRef: input.approvalRef,
    hook: ethers.ZeroAddress,
    hookDataHash: ethers.ZeroHash,
    expiresAt: input.expiresAt,
    requiresApproval: input.requiresApproval,
  };
}

function digestFor(input: PaymentManagerV2AuthorizeInput): string {
  const struct = expectedStruct(input);
  return paymentApprovalDigest(paymentApprovalDomain(CHAIN_ID, MANAGER), {
    paymentId: struct.paymentId,
    workspaceId: struct.workspaceId,
    agentId: struct.agentId,
    providerId: struct.providerId,
    payTo: struct.payTo,
    asset: struct.asset,
    amountBaseUnits: struct.amountBaseUnits,
    policyHash: struct.policyHash,
    policyVersion: struct.policyVersion,
    requestFingerprint: struct.requestFingerprint,
    hook: struct.hook,
    hookDataHash: struct.hookDataHash,
    expiresAt: struct.expiresAt,
  });
}

/** An `AuthorizationRecorded`-shaped state that matches `input` exactly. */
function recordedFrom(
  input: PaymentManagerV2AuthorizeInput,
  overrides: Record<string, unknown> = {},
) {
  const s = expectedStruct(input);
  return {
    status: 1,
    workspaceId: s.workspaceId,
    agentId: s.agentId,
    providerId: s.providerId,
    payTo: s.payTo,
    asset: s.asset,
    amountBaseUnits: s.amountBaseUnits,
    policyHash: s.policyHash,
    policyVersion: s.policyVersion,
    requestFingerprint: s.requestFingerprint,
    approvalRef: s.approvalRef,
    hook: ethers.ZeroAddress,
    hookDataHash: ethers.ZeroHash,
    expiresAt: s.expiresAt,
    approverCount: 0,
    ...overrides,
  };
}

function setup(
  state: {
    auth?: Record<string, unknown>;
    onChainDigest?: string;
    ready?: boolean;
  } = {},
) {
  const manager = {
    getAddress: jest.fn(async () => MANAGER),
    getAuthorization: jest.fn(async () => ({
      status: 0,
      ...state.auth,
    })),
    hashPaymentApproval: jest.fn(
      async () => state.onChainDigest ?? digestFor(BASE),
    ),
    isReadyForSettlement: jest.fn(async () => state.ready ?? true),
  };
  const writer = {
    send: jest.fn(async () => ({
      txHash: '0xnew',
      blockNumber: 1,
      alreadyDone: false,
    })),
    findEvent: jest.fn(async () => ({
      txHash: '0xold',
      blockNumber: 2,
      alreadyDone: true,
    })),
  };
  const adapter = new PaymentManagerV2Adapter(
    manager as unknown as Contract,
    writer as unknown as ProtocolV2Writer,
    { chainId: CHAIN_ID },
  );
  return { adapter, manager, writer };
}

describe('PaymentManagerV2Adapter.authorize', () => {
  it('authorizes an ALLOW payment with no approvers through authorizeWithApprovers', async () => {
    const { adapter, writer, manager } = setup();

    const result = await adapter.authorize(BASE);

    expect(writer.send).toHaveBeenCalledWith(
      expect.anything(),
      'AegoraPaymentManager',
      'authorizeWithApprovers',
      [expectedStruct(BASE), [], []],
    );
    expect(manager.hashPaymentApproval).not.toHaveBeenCalled();
    expect(result.alreadyDone).toBe(false);
  });

  it('refuses a REVIEW payment without approver signatures before sending anything', async () => {
    const { adapter, writer } = setup();

    await expect(
      adapter.authorize({ ...BASE, requiresApproval: true, approvals: [] }),
    ).rejects.toMatchObject({
      reason: expect.stringContaining('ApprovalsRequired') as string,
    });
    expect(writer.send).not.toHaveBeenCalled();
  });

  it('sorts approvers ascending and checksums them before sending', async () => {
    const input = {
      ...BASE,
      requiresApproval: true,
      approvals: [
        { approver: APPROVER_HIGH, signature: SIG },
        { approver: APPROVER_LOW, signature: SIG },
      ],
    };
    const { adapter, writer } = setup({ onChainDigest: digestFor(input) });

    await adapter.authorize(input);

    expect(writer.send).toHaveBeenCalledWith(
      expect.anything(),
      'AegoraPaymentManager',
      'authorizeWithApprovers',
      [
        expectedStruct(input),
        [ethers.getAddress(APPROVER_LOW), ethers.getAddress(APPROVER_HIGH)],
        [SIG, SIG],
      ],
    );
  });

  it('rejects the same approver listed twice', async () => {
    const { adapter, writer } = setup();

    await expect(
      adapter.authorize({
        ...BASE,
        requiresApproval: true,
        approvals: [
          { approver: APPROVER_LOW, signature: SIG },
          { approver: APPROVER_LOW.toLowerCase(), signature: SIG },
        ],
      }),
    ).rejects.toMatchObject({
      reason: expect.stringContaining('ApproverOrderInvalid') as string,
    });
    expect(writer.send).not.toHaveBeenCalled();
  });

  it('rejects more approvers than the contract allows', async () => {
    const { adapter, writer } = setup();
    const approvals = Array.from({ length: 17 }, (_, i) => ({
      approver: ethers.getAddress(
        ethers.zeroPadValue(ethers.toBeHex(i + 1), 20),
      ),
      signature: SIG,
    }));

    await expect(
      adapter.authorize({ ...BASE, requiresApproval: true, approvals }),
    ).rejects.toBeInstanceOf(ChainRevertError);
    expect(writer.send).not.toHaveBeenCalled();
  });

  it('rejects a signature that is not hex before sending', async () => {
    const { adapter, writer } = setup();

    await expect(
      adapter.authorize({
        ...BASE,
        requiresApproval: true,
        approvals: [{ approver: APPROVER_LOW, signature: 'not-hex' }],
      }),
    ).rejects.toBeInstanceOf(ChainConfigError);
    expect(writer.send).not.toHaveBeenCalled();
  });

  it('refuses to send approvals when the local EIP-712 digest differs from the contract', async () => {
    const input = {
      ...BASE,
      requiresApproval: true,
      approvals: [{ approver: APPROVER_LOW, signature: SIG }],
    };
    const { adapter, writer } = setup({
      onChainDigest: `0x${'ee'.repeat(32)}`,
    });

    await expect(adapter.authorize(input)).rejects.toThrow(
      'PaymentApproval digest mismatch',
    );
    expect(writer.send).not.toHaveBeenCalled();
  });

  it('replays an identical authorization as idempotent and returns the original event', async () => {
    const { adapter, writer } = setup({ auth: recordedFrom(BASE) });

    const result = await adapter.authorize(BASE);

    expect(writer.send).not.toHaveBeenCalled();
    expect(writer.findEvent).toHaveBeenCalledWith(
      expect.anything(),
      'AuthorizationRecorded',
      [ethers.id('prq_1'), ethers.id('ws_1'), ethers.id('agt_1')],
      expect.any(Function),
    );
    expect(result.alreadyDone).toBe(true);
  });

  it('fails closed when the paymentId was used with different fields', async () => {
    const { adapter, writer } = setup({
      auth: recordedFrom(BASE, { amountBaseUnits: 999n }),
    });

    await expect(adapter.authorize(BASE)).rejects.toMatchObject({
      reason: 'PaymentIdAlreadyUsed',
    });
    expect(writer.send).not.toHaveBeenCalled();
  });

  it('treats a different approver count as a different authorization', async () => {
    const input = {
      ...BASE,
      requiresApproval: true,
      approvals: [{ approver: APPROVER_LOW, signature: SIG }],
    };
    const { adapter, writer } = setup({
      auth: recordedFrom(input, { approverCount: 2 }),
    });

    await expect(adapter.authorize(input)).rejects.toMatchObject({
      reason: 'PaymentIdAlreadyUsed',
    });
    expect(writer.send).not.toHaveBeenCalled();
  });

  it('refuses a malformed policy hash without sending', async () => {
    const { adapter, writer } = setup();

    await expect(
      adapter.authorize({ ...BASE, policyHash: 'abcd' }),
    ).rejects.toBeInstanceOf(ChainConfigError);
    expect(writer.send).not.toHaveBeenCalled();
  });
});

describe('PaymentManagerV2Adapter reads', () => {
  it('checks settlement readiness with the zero hook, as the vault path does', async () => {
    const { adapter, manager } = setup({ ready: true });

    await expect(
      adapter.isReadyForSettlement({
        paymentId: 'prq_1',
        agentId: 'agt_1',
        payTo: PAYTO,
        asset: ASSET,
        amountBaseUnits: 1_000_000n,
      }),
    ).resolves.toBe(true);
    expect(manager.isReadyForSettlement).toHaveBeenCalledWith(
      ethers.id('prq_1'),
      ethers.id('agt_1'),
      ethers.getAddress(PAYTO),
      ethers.getAddress(ASSET),
      1_000_000n,
      ethers.ZeroAddress,
      ethers.ZeroHash,
    );
  });

  it('maps the on-chain authorization state for the outcome checks', async () => {
    const { adapter } = setup({
      auth: {
        status: 2,
        agentId: ethers.id('agt_1'),
        // ethers returns checksummed addresses from contract reads.
        payTo: ethers.getAddress(PAYTO),
        asset: ethers.getAddress(ASSET),
        amountBaseUnits: 1_000_000n,
        expiresAt: 1_900_000_000n,
        approverCount: 0,
      },
    });

    await expect(adapter.getAuthorization('prq_1')).resolves.toEqual({
      status: 2,
      agentId: ethers.id('agt_1'),
      payTo: ethers.getAddress(PAYTO),
      asset: ethers.getAddress(ASSET),
      amountBaseUnits: 1_000_000n,
      expiresAt: 1_900_000_000n,
      approverCount: 0,
    });
  });
});

describe('paymentApprovalMessageFor', () => {
  const input: PaymentManagerV2AuthorizeInput = {
    paymentId: 'pay-1',
    workspaceId: 'ws-1',
    agentId: 'agt-1',
    providerId: 'prov-1',
    payTo: '0x00000000000000000000000000000000000000aa',
    asset: '0x00000000000000000000000000000000000000bb',
    amountBaseUnits: 2_000n,
    policyHash: `0x${'AB'.repeat(32)}`,
    policyVersion: 3n,
    requestFingerprint: `0x${'CD'.repeat(32)}`,
    approvalRef: ethers.ZeroHash,
    expiresAt: 1_900_000_000n,
    requiresApproval: true,
    approvals: [],
  };

  it('hashes ids and normalizes addresses and hashes the way authorize sends them', () => {
    const message = paymentApprovalMessageFor(input);
    expect(message).toEqual({
      paymentId: toPaymentBytes32('pay-1'),
      workspaceId: expect.stringMatching(/^0x[0-9a-f]{64}$/),
      agentId: toAgentBytes32('agt-1'),
      providerId: expect.stringMatching(/^0x[0-9a-f]{64}$/),
      payTo: ethers.getAddress(input.payTo),
      asset: ethers.getAddress(input.asset),
      amountBaseUnits: 2_000n,
      policyHash: `0x${'ab'.repeat(32)}`,
      policyVersion: 3n,
      requestFingerprint: `0x${'cd'.repeat(32)}`,
      hook: ethers.ZeroAddress,
      hookDataHash: ethers.ZeroHash,
      expiresAt: 1_900_000_000n,
    });
  });

  it('produces a message whose signature recovers to the approver', async () => {
    const approver = ethers.Wallet.createRandom();
    const domain = paymentApprovalDomain(
      84532,
      '0x00000000000000000000000000000000000000cc',
    );
    const types = PAYMENT_APPROVAL_TYPES;
    const message = paymentApprovalMessageFor(input);
    const signature = await approver.signTypedData(domain, types, message);
    expect(ethers.verifyTypedData(domain, types, message, signature)).toBe(
      approver.address,
    );
  });
});
