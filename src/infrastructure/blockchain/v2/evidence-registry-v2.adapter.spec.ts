import type { Contract } from 'ethers';
import { ethers } from 'ethers';
import { ChainConfigError, ChainRevertError } from '../chain.errors';
import { EvidenceRegistryV2Adapter } from './evidence-registry-v2.adapter';
import type { ProtocolV2Writer } from './protocol-v2-writer';

const HASH = `0x${'a'.repeat(64)}`;
const OTHER_HASH = `0x${'b'.repeat(64)}`;
const ROOT = `0x${'c'.repeat(64)}`;
const MANIFEST = `0x${'d'.repeat(64)}`;
const KEY = ethers.id('pay_1');
const BATCH = ethers.id('batch_1');
const WS = ethers.id('ws_1');

function fakeWriter() {
  return {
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
}

function setup(state: { receipt?: unknown; batch?: unknown } = {}) {
  const evidence = {
    getReceipt: jest.fn(
      async () =>
        state.receipt ?? {
          receiptHash: ethers.ZeroHash,
          anchoredAt: 0n,
          anchoredBy: ethers.ZeroAddress,
        },
    ),
    getBatch: jest.fn(
      async () =>
        state.batch ?? {
          workspaceId: ethers.ZeroHash,
          merkleRoot: ethers.ZeroHash,
          leafCount: 0,
          manifestHash: ethers.ZeroHash,
          anchoredAt: 0n,
          anchoredBy: ethers.ZeroAddress,
        },
    ),
    verifyReceiptProof: jest.fn(async () => true),
  };
  const writer = fakeWriter();
  const adapter = new EvidenceRegistryV2Adapter(
    evidence as unknown as Contract,
    writer as unknown as ProtocolV2Writer,
  );
  return { adapter, evidence, writer };
}

describe('EvidenceRegistryV2Adapter', () => {
  it('anchors a fresh receipt keyed by payment id, normalizing the hash', async () => {
    const { adapter, writer } = setup();
    const result = await adapter.anchorReceipt({
      paymentRequestId: 'pay_1',
      receiptHash: 'a'.repeat(64),
    });
    expect(writer.send).toHaveBeenCalledWith(
      expect.anything(),
      'AegoraEvidenceRegistry',
      'anchorReceipt',
      [KEY, HASH],
    );
    expect(result.alreadyDone).toBe(false);
  });

  it('replays an identical receipt without sending a second transaction', async () => {
    const { adapter, writer } = setup({
      receipt: {
        receiptHash: HASH,
        anchoredAt: 100n,
        anchoredBy: ethers.ZeroAddress,
      },
    });
    const result = await adapter.anchorReceipt({
      paymentRequestId: 'pay_1',
      receiptHash: HASH,
    });
    expect(writer.send).not.toHaveBeenCalled();
    expect(writer.findEvent).toHaveBeenCalledWith(
      expect.anything(),
      'ReceiptAnchored',
      [KEY],
      expect.any(Function),
    );
    expect(result.alreadyDone).toBe(true);
  });

  it('fails closed when a payment key already holds a different receipt hash', async () => {
    const { adapter, writer } = setup({
      receipt: {
        receiptHash: OTHER_HASH,
        anchoredAt: 100n,
        anchoredBy: ethers.ZeroAddress,
      },
    });
    await expect(
      adapter.anchorReceipt({ paymentRequestId: 'pay_1', receiptHash: HASH }),
    ).rejects.toBeInstanceOf(ChainRevertError);
    expect(writer.send).not.toHaveBeenCalled();
  });

  it('rejects receipt hashes that are not 32 bytes before touching the chain', async () => {
    const { adapter, evidence, writer } = setup();
    await expect(
      adapter.anchorReceipt({
        paymentRequestId: 'pay_1',
        receiptHash: '0x1234',
      }),
    ).rejects.toThrow(/receiptHash must be exactly 32 bytes/);
    expect(evidence.getReceipt).not.toHaveBeenCalled();
    expect(writer.send).not.toHaveBeenCalled();
  });

  it('anchors a fresh Merkle batch root scoped by workspace', async () => {
    const { adapter, writer } = setup();
    await adapter.anchorBatch({
      batchId: 'batch_1',
      workspaceId: 'ws_1',
      merkleRoot: ROOT,
      leafCount: 3,
      manifestHash: MANIFEST,
    });
    expect(writer.send).toHaveBeenCalledWith(
      expect.anything(),
      'AegoraEvidenceRegistry',
      'anchorReceiptBatch',
      [BATCH, WS, ROOT, 3, MANIFEST],
    );
  });

  it('replays an identical batch and fails closed on different content', async () => {
    const stored = {
      workspaceId: WS,
      merkleRoot: ROOT,
      leafCount: 3,
      manifestHash: MANIFEST,
      anchoredAt: 100n,
      anchoredBy: ethers.ZeroAddress,
    };
    const same = setup({ batch: stored });
    await same.adapter.anchorBatch({
      batchId: 'batch_1',
      workspaceId: 'ws_1',
      merkleRoot: ROOT,
      leafCount: 3,
      manifestHash: MANIFEST,
    });
    expect(same.writer.send).not.toHaveBeenCalled();
    expect(same.writer.findEvent).toHaveBeenCalledWith(
      expect.anything(),
      'ReceiptBatchAnchored',
      [BATCH, WS],
      expect.any(Function),
    );

    const drifted = setup({ batch: stored });
    await expect(
      drifted.adapter.anchorBatch({
        batchId: 'batch_1',
        workspaceId: 'ws_1',
        merkleRoot: OTHER_HASH,
        leafCount: 3,
        manifestHash: MANIFEST,
      }),
    ).rejects.toBeInstanceOf(ChainRevertError);
    expect(drifted.writer.send).not.toHaveBeenCalled();
  });

  it('rejects an empty batch (leafCount 0) before sending', async () => {
    const { adapter, writer } = setup();
    await expect(
      adapter.anchorBatch({
        batchId: 'batch_1',
        workspaceId: 'ws_1',
        merkleRoot: ROOT,
        leafCount: 0,
        manifestHash: MANIFEST,
      }),
    ).rejects.toBeInstanceOf(ChainConfigError);
    expect(writer.send).not.toHaveBeenCalled();
  });

  it('forwards proof verification to the contract with bytes32 keys', async () => {
    const { adapter, evidence } = setup();
    const proof = [`0x${'e'.repeat(64)}`];
    await expect(
      adapter.verifyReceiptProof({
        batchId: 'batch_1',
        paymentRequestId: 'pay_1',
        receiptHash: HASH,
        proof,
      }),
    ).resolves.toBe(true);
    expect(evidence.verifyReceiptProof).toHaveBeenCalledWith(
      BATCH,
      KEY,
      HASH,
      proof,
    );
  });
});
