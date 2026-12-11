import { ConfigService } from '@nestjs/config';
import { ReceiptAnchorStatuses } from '../domain/receipt-anchor-status';
import { RpcEvidenceAnchorAdapter } from './rpc-evidence-anchor.adapter';

describe('RpcEvidenceAnchorAdapter', () => {
  const hash =
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

  function adapter(env: Record<string, string | undefined> = {}) {
    const config = {
      get: (key: string) => env[key],
    } as unknown as ConfigService;
    return new RpcEvidenceAnchorAdapter(config);
  }

  it('returns UNANCHORED when RPC config is missing (no invented tx hash)', async () => {
    const result = await adapter().anchor('payment-request-1', hash);
    expect(result.status).toBe(ReceiptAnchorStatuses.UNANCHORED);
    expect(result.reference).toBeNull();
    expect(result.detail).toMatch(/missing/i);
  });

  it('anchors via registry when handles succeed', async () => {
    const a = adapter({
      BLOCKCHAIN_RPC_URL: 'http://127.0.0.1:8545',
      AEGORA_EVIDENCE_REGISTRY_ADDRESS:
        '0x0000000000000000000000000000000000000001',
      EVIDENCE_REGISTRAR_PRIVATE_KEY:
        '0x1111111111111111111111111111111111111111111111111111111111111111',
    });
    a.useHandles({
      reader: {
        getReceipt: async () => ({
          receiptHash: `0x${'0'.repeat(64)}`,
          anchoredAt: 0n,
        }),
      },
      registrar: {
        anchorReceipt: async () => ({
          hash: '0xdeadbeef',
          wait: async () => ({ hash: '0xdeadbeef' }),
        }),
      },
    });

    const result = await a.anchor('payment-request-1', hash);
    expect(result.status).toBe(ReceiptAnchorStatuses.ANCHORED);
    expect(result.reference).toBe('0xdeadbeef');
  });

  it('returns FAILED when registry call throws (still no fake hash)', async () => {
    const a = adapter({
      BLOCKCHAIN_RPC_URL: 'http://127.0.0.1:8545',
      AEGORA_EVIDENCE_REGISTRY_ADDRESS:
        '0x0000000000000000000000000000000000000001',
      EVIDENCE_REGISTRAR_PRIVATE_KEY:
        '0x1111111111111111111111111111111111111111111111111111111111111111',
    });
    a.useHandles({
      reader: {
        getReceipt: async () => ({
          receiptHash: `0x${'0'.repeat(64)}`,
          anchoredAt: 0n,
        }),
      },
      registrar: {
        anchorReceipt: async () => {
          throw new Error('Registry: evidence exists');
        },
      },
    });

    const result = await a.anchor('payment-request-1', hash);
    expect(result.status).toBe(ReceiptAnchorStatuses.FAILED);
    expect(result.reference).toBeNull();
    expect(result.detail).toMatch(/evidence exists/i);
  });
});
