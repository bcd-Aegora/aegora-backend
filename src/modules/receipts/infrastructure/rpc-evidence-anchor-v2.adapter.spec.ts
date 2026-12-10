import type { ConfigService } from '@nestjs/config';
import {
  ChainRevertError,
  ChainUncertainError,
} from '../../../infrastructure/blockchain/chain.errors';
import type { EvidenceRegistryV2Adapter } from '../../../infrastructure/blockchain/v2/evidence-registry-v2.adapter';
import { ReceiptAnchorStatuses } from '../domain/receipt-anchor-status';
import { RpcEvidenceAnchorV2Adapter } from './rpc-evidence-anchor-v2.adapter';

const HASH = 'a'.repeat(64);

function adapter(env: Record<string, string | undefined> = {}) {
  const config = { get: (key: string) => env[key] } as unknown as ConfigService;
  return new RpcEvidenceAnchorV2Adapter(config);
}

function evidenceStub(
  anchorReceipt: EvidenceRegistryV2Adapter['anchorReceipt'],
): EvidenceRegistryV2Adapter {
  return { anchorReceipt } as unknown as EvidenceRegistryV2Adapter;
}

describe('RpcEvidenceAnchorV2Adapter', () => {
  it('reports its mode as rpc-v2', () => {
    expect(adapter().mode()).toBe('rpc-v2');
  });

  it('returns UNANCHORED when paymentRequestId context is missing', async () => {
    const result = await adapter().anchor(HASH);
    expect(result.status).toBe(ReceiptAnchorStatuses.UNANCHORED);
    expect(result.reference).toBeNull();
    expect(result.detail).toMatch(/paymentRequestId/);
  });

  it('returns UNANCHORED when Protocol V2 config is missing (no invented tx hash)', async () => {
    const result = await adapter().anchor(HASH, { paymentRequestId: 'pay_1' });
    expect(result.status).toBe(ReceiptAnchorStatuses.UNANCHORED);
    expect(result.reference).toBeNull();
    expect(result.detail).toMatch(/missing BLOCKCHAIN_RPC_URL/);
  });

  it('never falls back to the V1 payment authorizer key for evidence', async () => {
    const result = await adapter({
      BLOCKCHAIN_RPC_URL: 'http://127.0.0.1:8545',
      CHAIN_ID: '31337',
      AEGORA_DEPLOYMENT_MANIFEST_PATH: 'missing.json',
      PAYMENT_AUTHORIZER_PRIVATE_KEY: `0x${'1'.repeat(64)}`,
    }).anchor(HASH, { paymentRequestId: 'pay_1' });
    expect(result.status).toBe(ReceiptAnchorStatuses.UNANCHORED);
    expect(result.detail).toMatch(/missing EVIDENCE_ANCHOR_PRIVATE_KEY/);
  });

  it('anchors via the V2 evidence registry and returns the tx hash', async () => {
    const a = adapter();
    a.useAdapter(
      evidenceStub(async () => ({
        txHash: '0xfeed',
        blockNumber: 9,
        alreadyDone: false,
      })),
    );
    const result = await a.anchor(HASH, { paymentRequestId: 'pay_1' });
    expect(result).toEqual({
      status: ReceiptAnchorStatuses.ANCHORED,
      reference: '0xfeed',
      detail: null,
    });
  });

  it('reports an identical prior anchor as ANCHORED with an existing-reference marker', async () => {
    const a = adapter();
    a.useAdapter(
      evidenceStub(async () => ({
        txHash: null,
        blockNumber: 0,
        alreadyDone: true,
      })),
    );
    const result = await a.anchor(HASH, { paymentRequestId: 'pay_1' });
    expect(result.status).toBe(ReceiptAnchorStatuses.ANCHORED);
    expect(result.reference).toBe(`evidence-v2:existing:${HASH}`);
    expect(result.detail).toMatch(/already anchored/i);
  });

  it('returns FAILED with the revert reason and no fake hash', async () => {
    const a = adapter();
    a.useAdapter(
      evidenceStub(async () => {
        throw new ChainRevertError(
          'Registry: receipt key exists with a different hash',
          'AegoraEvidenceRegistry',
          'anchorReceipt',
        );
      }),
    );
    const result = await a.anchor(HASH, { paymentRequestId: 'pay_1' });
    expect(result.status).toBe(ReceiptAnchorStatuses.FAILED);
    expect(result.reference).toBeNull();
    expect(result.detail).toMatch(/different hash/);
  });

  it('marks an unknown submission outcome as UNCERTAIN so reconciliation is not skipped', async () => {
    const a = adapter();
    a.useAdapter(
      evidenceStub(async () => {
        throw new ChainUncertainError('Receipt timeout', `0x${'f'.repeat(64)}`);
      }),
    );
    const result = await a.anchor(HASH, { paymentRequestId: 'pay_1' });
    expect(result.status).toBe(ReceiptAnchorStatuses.FAILED);
    expect(result.reference).toBeNull();
    expect(result.detail).toMatch(/^UNCERTAIN: /);
    expect(result.detail).not.toMatch(/f{64}/);
  });
});
