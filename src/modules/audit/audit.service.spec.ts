import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { Decisions } from '../policies/domain/decision';
import { InMemoryWorkspaceAccess } from '../identity/in-memory-workspace-access';
import { AuditService } from './audit.service';
import { InMemoryAuditTimelineAdapter } from './infrastructure/in-memory-audit-timeline.adapter';

describe('AuditService', () => {
  const workspaceId = 'ws_1';
  const userSubject = 'user-1';

  let timelines: InMemoryAuditTimelineAdapter;
  let workspaceAccess: InMemoryWorkspaceAccess;
  let service: AuditService;

  beforeEach(() => {
    timelines = new InMemoryAuditTimelineAdapter();
    workspaceAccess = new InMemoryWorkspaceAccess();
    workspaceAccess.seed({ workspaceId, userSubject, role: 'OWNER' });
    service = new AuditService(timelines, workspaceAccess);
  });

  it('returns a reconstructed timeline for a payment request', async () => {
    timelines.seed({
      paymentRequest: {
        id: 'prq_1',
        workspaceId,
        agentId: 'agt_1',
        amountBaseUnits: '1000',
        asset: 'USDC',
        network: 'eip155:84532',
        providerId: 'prov_demo',
        requestFingerprint: 'fp',
        correlationId: null,
        createdAt: new Date('2026-11-12T10:00:00.000Z'),
      },
      decision: {
        decision: Decisions.ALLOW,
        reasonCodes: [],
        policyVersion: 1,
        policyHash: 'ph',
        evaluatedAt: new Date('2026-11-12T10:00:01.000Z'),
      },
      approval: null,
      transaction: null,
      receipt: null,
    });

    const timeline = await service.getTimeline(
      workspaceId,
      userSubject,
      'prq_1',
    );
    expect(timeline.paymentRequestId).toBe('prq_1');
    expect(timeline.steps).toHaveLength(5);
  });

  it('404s when the payment request is missing', async () => {
    await expect(
      service.getTimeline(workspaceId, userSubject, 'missing'),
    ).rejects.toMatchObject({
      code: ErrorCodes.PAYMENT_REQUEST_NOT_FOUND,
    } satisfies Partial<AppError>);
  });
});
