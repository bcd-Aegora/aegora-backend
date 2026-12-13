import { ApprovalStatuses } from '../../approvals/domain/approval-status';
import { Decisions } from '../../policies/domain/decision';
import { TransactionStatuses } from '../../payments/domain/transaction-status';
import { ReceiptAnchorStatuses } from '../../receipts/domain/receipt-anchor-status';
import {
  AuditStepIds,
  AuditStepStates,
  buildAuditTimeline,
} from './audit-timeline';

describe('buildAuditTimeline', () => {
  const baseRequest = {
    id: 'prq_1',
    workspaceId: 'ws_1',
    agentId: 'agt_1',
    amountBaseUnits: '50000',
    asset: 'USDC',
    network: 'eip155:84532',
    providerId: 'prov_demo',
    requestFingerprint: 'fp_1',
    correlationId: 'cor_1',
    createdAt: new Date('2026-11-12T10:00:00.000Z'),
  };

  it('shows the requested amount in USDC, not in base units', () => {
    const timeline = buildAuditTimeline({
      paymentRequest: baseRequest,
      decision: null,
      approval: null,
      transaction: null,
      receipt: null,
    });

    expect(
      timeline.steps.find((s) => s.id === AuditStepIds.REQUEST)?.summary,
    ).toBe('0.05 USDC to prov_demo on eip155:84532');
  });

  it('reconstructs ALLOW → settle → receipt path', () => {
    const timeline = buildAuditTimeline({
      paymentRequest: baseRequest,
      decision: {
        decision: Decisions.ALLOW,
        reasonCodes: [],
        policyVersion: 1,
        policyHash: 'ph',
        evaluatedAt: new Date('2026-11-12T10:00:01.000Z'),
        trustEvidence: {
          verified: true,
          adminVerified: true,
          settledCount: 2,
          failedCount: 0,
          ownershipBound: true,
        },
      },
      approval: null,
      transaction: {
        id: 'tx_1',
        status: TransactionStatuses.SETTLED,
        settlementReference: 'stub:1',
        failureDetail: null,
        submittedAt: new Date('2026-11-12T10:00:02.000Z'),
        completedAt: new Date('2026-11-12T10:00:03.000Z'),
        createdAt: new Date('2026-11-12T10:00:02.000Z'),
      },
      receipt: {
        id: 'rcpt_1',
        receiptHash: 'aa'.repeat(32),
        anchorStatus: ReceiptAnchorStatuses.ANCHORED,
        anchorReference: `inprocess:${'aa'.repeat(32)}`,
        anchorDetail: null,
        anchoredAt: new Date('2026-11-12T10:00:04.000Z'),
        createdAt: new Date('2026-11-12T10:00:04.000Z'),
      },
    });

    expect(timeline.steps.map((s) => [s.id, s.state])).toEqual([
      [AuditStepIds.REQUEST, AuditStepStates.DONE],
      [AuditStepIds.PREFLIGHT, AuditStepStates.DONE],
      [AuditStepIds.APPROVAL, AuditStepStates.SKIPPED],
      [AuditStepIds.PAYMENT, AuditStepStates.DONE],
      [AuditStepIds.RECEIPT, AuditStepStates.DONE],
    ]);
    expect(timeline.decision).toBe(Decisions.ALLOW);
    expect(
      timeline.steps.find((s) => s.id === AuditStepIds.PREFLIGHT)?.summary,
    ).toContain('Trust: admin=yes, ownership=bound, settled=2, failed=0');
  });

  it('marks BLOCK preflight as failed and skips payment/receipt', () => {
    const timeline = buildAuditTimeline({
      paymentRequest: baseRequest,
      decision: {
        decision: Decisions.BLOCK,
        reasonCodes: ['DUPLICATE_REQUEST'],
        policyVersion: 1,
        policyHash: 'ph',
        evaluatedAt: new Date('2026-11-12T10:00:01.000Z'),
      },
      approval: null,
      transaction: null,
      receipt: null,
    });

    expect(
      timeline.steps.find((s) => s.id === AuditStepIds.PREFLIGHT)?.state,
    ).toBe(AuditStepStates.FAILED);
    expect(
      timeline.steps.find((s) => s.id === AuditStepIds.PAYMENT)?.state,
    ).toBe(AuditStepStates.SKIPPED);
  });

  it('tracks pending REVIEW approval', () => {
    const timeline = buildAuditTimeline({
      paymentRequest: baseRequest,
      decision: {
        decision: Decisions.REVIEW,
        reasonCodes: ['APPROVAL_REQUIRED'],
        policyVersion: 2,
        policyHash: 'ph2',
        evaluatedAt: new Date('2026-11-12T10:00:01.000Z'),
      },
      approval: {
        id: 'apr_1',
        status: ApprovalStatuses.PENDING,
        decidedBySubject: null,
        decidedAt: null,
        expiresAt: new Date('2026-11-12T11:00:00.000Z'),
        createdAt: new Date('2026-11-12T10:00:01.000Z'),
      },
      transaction: null,
      receipt: null,
    });

    expect(
      timeline.steps.find((s) => s.id === AuditStepIds.APPROVAL),
    ).toMatchObject({
      state: AuditStepStates.PENDING,
      title: 'Waiting for a reviewer',
    });
  });
});
