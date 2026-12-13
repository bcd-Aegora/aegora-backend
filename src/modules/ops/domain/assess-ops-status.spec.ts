import type {
  OpsChainSyncSummary,
  OpsPaymentSummary,
} from '../ports/ops-activity.reader';
import type {
  OpsChainSnapshot,
  OpsWalletSnapshot,
} from '../ports/ops-chain-probe.port';
import {
  LOW_GAS_WEI,
  assessOpsStatus,
  type OpsAssessmentInput,
} from './assess-ops-status';

const ETH = 10n ** 18n;

const wallet = (
  overrides: Partial<OpsWalletSnapshot> = {},
): OpsWalletSnapshot => ({
  role: 'SETTLEMENT_SIGNER',
  address: '0x00000000000000000000000000000000000000a1',
  nativeWei: ETH.toString(),
  usdcBaseUnits: null,
  ...overrides,
});

const healthyChain = (
  wallets: OpsWalletSnapshot[] = [wallet()],
): OpsChainSnapshot => ({
  configured: true,
  reachable: true,
  chainId: 84532,
  blockNumber: 100,
  blockAgeSeconds: 2,
  wallets,
  autoFundCapBaseUnits: '10000000',
});

const quietSync: OpsChainSyncSummary = {
  pending: 0,
  processing: 0,
  failed: 0,
  stuck: 0,
  oldestOpenCreatedAt: null,
};

const quietPayments: OpsPaymentSummary = {
  byStatus: { CREATED: 0, SUBMITTED: 0, SETTLED: 3, FAILED: 0, UNCERTAIN: 0 },
  uncertain: [],
  stuckSubmitted: 0,
};

const input = (
  overrides: Partial<OpsAssessmentInput> = {},
): OpsAssessmentInput => ({
  readiness: [
    { name: 'postgres', kind: 'required', status: 'ok' },
    { name: 'redis', kind: 'required', status: 'ok' },
  ],
  chain: healthyChain(),
  chainSync: quietSync,
  payments: quietPayments,
  webhooks: { failed: 0, retrying: 0 },
  ...overrides,
});

const codes = (i: OpsAssessmentInput) =>
  assessOpsStatus(i).issues.map((x) => x.code);

describe('assessOpsStatus', () => {
  it('is ok with no issues when everything is healthy', () => {
    expect(assessOpsStatus(input())).toEqual({ overall: 'ok', issues: [] });
  });

  it('is ok without an RPC configured (off-chain mode is not a fault)', () => {
    expect(
      assessOpsStatus(input({ chain: { configured: false } })).overall,
    ).toBe('ok');
  });

  it('flags a required dependency that is down as critical, but not an informational one', () => {
    const result = assessOpsStatus(
      input({
        readiness: [
          {
            name: 'postgres',
            kind: 'required',
            status: 'down',
            detail: 'ECONNREFUSED',
          },
          { name: 'blockchain_rpc', kind: 'info', status: 'down' },
        ],
      }),
    );
    expect(result.overall).toBe('critical');
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatchObject({
      code: 'DEPENDENCY_DOWN',
      title: 'postgres is down: ECONNREFUSED',
    });
  });

  it('flags an unreachable RPC as critical', () => {
    expect(
      codes(
        input({
          chain: { configured: true, reachable: false, error: 'timeout' },
        }),
      ),
    ).toEqual(['RPC_UNREACHABLE']);
  });

  it('warns when the chain head is stale', () => {
    expect(
      codes(
        input({
          chain: {
            ...healthyChain(),
            blockAgeSeconds: 600,
          } as OpsChainSnapshot,
        }),
      ),
    ).toEqual(['CHAIN_HEAD_STALE']);
  });

  it('is critical when a wallet has no gas and warns just below the low-gas line', () => {
    const empty = assessOpsStatus(
      input({ chain: healthyChain([wallet({ nativeWei: '0' })]) }),
    );
    expect(empty.overall).toBe('critical');
    expect(empty.issues[0].code).toBe('WALLET_NO_GAS');
    expect(empty.issues[0].action).toContain('no payment can be executed');
    expect(empty.issues[0].action).toContain(
      '0x00000000000000000000000000000000000000a1',
    );

    expect(
      codes(
        input({
          chain: healthyChain([
            wallet({ nativeWei: (LOW_GAS_WEI - 1n).toString() }),
          ]),
        }),
      ),
    ).toEqual(['WALLET_LOW_GAS']);
    expect(
      codes(
        input({
          chain: healthyChain([wallet({ nativeWei: LOW_GAS_WEI.toString() })]),
        }),
      ),
    ).toEqual([]);
  });

  it('checks the Fund Manager USDC against the per-agent funding cap', () => {
    const fm = (usdc: string) =>
      healthyChain([wallet({ role: 'FUND_MANAGER', usdcBaseUnits: usdc })]);
    expect(codes(input({ chain: fm('0') }))).toEqual(['FUND_MANAGER_NO_USDC']);
    expect(codes(input({ chain: fm('9999999') }))).toEqual([
      'FUND_MANAGER_LOW_USDC',
    ]);
    expect(codes(input({ chain: fm('10000000') }))).toEqual([]);
  });

  it('does not judge low USDC when automatic funding is off (no cap)', () => {
    const chain = {
      ...healthyChain([wallet({ role: 'FUND_MANAGER', usdcBaseUnits: '1' })]),
      autoFundCapBaseUnits: null,
    } as OpsChainSnapshot;
    expect(codes(input({ chain }))).toEqual([]);
  });

  it('treats unknown payment outcomes as critical and tells the operator not to pay again', () => {
    const result = assessOpsStatus(
      input({
        payments: {
          ...quietPayments,
          uncertain: [
            {
              id: 'tx_1',
              paymentRequestId: 'prq_1',
              amountBaseUnits: '1000000',
              asset: 'USDC',
              createdAt: new Date('2026-12-10T00:00:00Z'),
            },
          ],
        },
      }),
    );
    expect(result.overall).toBe('critical');
    expect(result.issues[0].code).toBe('PAYMENTS_UNCERTAIN');
    expect(result.issues[0].action).toMatch(/do not pay them again/i);
  });

  it('warns on failed and stuck chain-sync jobs and failed payments', () => {
    const result = assessOpsStatus(
      input({
        chainSync: { ...quietSync, failed: 2, stuck: 1 },
        payments: {
          ...quietPayments,
          byStatus: { ...quietPayments.byStatus, FAILED: 4 },
        },
      }),
    );
    expect(result.overall).toBe('warning');
    expect(result.issues.map((i) => i.code)).toEqual([
      'CHAIN_SYNC_FAILED',
      'CHAIN_SYNC_STUCK',
      'PAYMENTS_FAILED',
    ]);
  });

  it('warns about payments stuck in SUBMITTED', () => {
    expect(
      codes(input({ payments: { ...quietPayments, stuckSubmitted: 2 } })),
    ).toEqual(['PAYMENTS_STUCK']);
  });

  it('warns about webhooks that gave up, not ones still retrying', () => {
    expect(codes(input({ webhooks: { failed: 0, retrying: 3 } }))).toEqual([]);
    expect(codes(input({ webhooks: { failed: 1, retrying: 0 } }))).toEqual([
      'WEBHOOKS_FAILED',
    ]);
  });

  it('lists critical issues before warnings', () => {
    const result = assessOpsStatus(
      input({
        chainSync: { ...quietSync, failed: 1 },
        chain: healthyChain([wallet({ nativeWei: '0' })]),
      }),
    );
    expect(result.issues.map((i) => i.severity)).toEqual([
      'critical',
      'warning',
    ]);
  });
});
