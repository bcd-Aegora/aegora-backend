import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { InMemoryWorkspaceAccess } from '../identity/in-memory-workspace-access';
import { ReasonCodes } from '../policies/domain/reason-codes';
import { ApprovalsService } from './approvals.service';
import { ApprovalStatuses } from './domain/approval-status';
import { InMemoryApprovalRepository } from './infrastructure/in-memory-approval.repository';

describe('ApprovalsService', () => {
  const workspaceId = 'ws_1';
  const userSubject = 'user-1';
  const now = new Date('2026-11-10T12:00:00.000Z');

  let approvals: InMemoryApprovalRepository;
  let service: ApprovalsService;
  let approvalId: string;

  beforeEach(async () => {
    approvals = new InMemoryApprovalRepository();
    const workspaceAccess = new InMemoryWorkspaceAccess();
    workspaceAccess.seed({ workspaceId, userSubject, role: 'OWNER' });
    service = new ApprovalsService(approvals, workspaceAccess);

    const created = await approvals.create({
      workspaceId,
      agentId: 'agent_1',
      paymentRequestId: 'prq_1',
      policyDecisionId: 'dec_1',
      amountBaseUnits: '150000',
      asset: 'USDC',
      network: 'eip155:84532',
      providerId: 'prov_1',
      category: 'data',
      reasonCodes: [ReasonCodes.APPROVAL_REQUIRED],
      policyVersion: 1,
      policyHash: 'hash',
      expiresAt: new Date('2026-11-10T13:00:00.000Z'),
    });
    approvalId = created.id;
  });

  it('approves a pending request and records the actor', async () => {
    const approved = await service.approve({
      workspaceId,
      userSubject,
      approvalId,
      note: 'Looks fine',
      now,
    });
    expect(approved.status).toBe(ApprovalStatuses.APPROVED);
    expect(approved.decidedBySubject).toBe(userSubject);
    expect(approved.decisionNote).toBe('Looks fine');
  });

  it('rejects a pending request', async () => {
    const rejected = await service.reject({
      workspaceId,
      userSubject,
      approvalId,
      note: 'Too risky',
      now,
    });
    expect(rejected.status).toBe(ApprovalStatuses.REJECTED);
  });

  it('cannot decide twice', async () => {
    await service.approve({
      workspaceId,
      userSubject,
      approvalId,
      now,
    });
    await expect(
      service.reject({
        workspaceId,
        userSubject,
        approvalId,
        now,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.APPROVAL_NOT_PENDING,
    } satisfies Partial<AppError>);
  });

  it('expires pending approvals that are past expiresAt', async () => {
    await expect(
      service.approve({
        workspaceId,
        userSubject,
        approvalId,
        now: new Date('2026-11-10T14:00:00.000Z'),
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.APPROVAL_EXPIRED,
    } satisfies Partial<AppError>);

    const listed = await service.list(workspaceId, userSubject);
    expect(listed[0]?.status).toBe(ApprovalStatuses.EXPIRED);
  });

  it('hides approvals outside the workspace', async () => {
    await expect(
      service.get('ws_other', userSubject, approvalId),
    ).rejects.toMatchObject({
      code: ErrorCodes.WORKSPACE_ACCESS_DENIED,
    } satisfies Partial<AppError>);
  });

  it('denies DEVELOPER approve and approvals read', async () => {
    const workspaceAccess = new InMemoryWorkspaceAccess();
    workspaceAccess.seed({
      workspaceId,
      userSubject: 'dev-1',
      role: 'DEVELOPER',
    });
    const denied = new ApprovalsService(approvals, workspaceAccess);

    await expect(
      denied.list(workspaceId, 'dev-1'),
    ).rejects.toMatchObject({
      code: ErrorCodes.WORKSPACE_ROLE_DENIED,
    } satisfies Partial<AppError>);

    await expect(
      denied.approve({
        workspaceId,
        userSubject: 'dev-1',
        approvalId,
        now,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.WORKSPACE_ROLE_DENIED,
    } satisfies Partial<AppError>);
  });
});
