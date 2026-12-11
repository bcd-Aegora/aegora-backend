import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';
import { getAddress } from 'ethers';
import { AppError } from '../../src/app/errors/app-error';
import { ErrorCodes } from '../../src/app/errors/error-codes';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { ApproversService } from '../../src/modules/approvers/approvers.service';
import { PrismaWorkspaceApproverRepository } from '../../src/modules/approvers/infrastructure/prisma-workspace-approver.repository';
import { BullmqChainSyncAdapter } from '../../src/modules/chain-sync/infrastructure/bullmq-chain-sync.adapter';
import { PrismaChainSyncJobStore } from '../../src/modules/chain-sync/infrastructure/prisma-chain-sync-job.store';
import { PrismaWorkspaceAccess } from '../../src/modules/identity/prisma-workspace-access';
import { testDatabaseUrl } from './test-database';

const workspaceId = `ws_db_approvers_${randomUUID()}`;
const owner = 'user_owner';
const admin = 'user_admin';
const approverA = '0x00000000000000000000000000000000000000a1';
const approverB = '0x00000000000000000000000000000000000000b2';

describe('Workspace approvers (database)', () => {
  let prisma: PrismaService;
  let service: ApproversService;
  let repository: PrismaWorkspaceApproverRepository;
  let queue: { add: jest.Mock };

  beforeAll(async () => {
    const url = testDatabaseUrl();
    prisma = new PrismaService({
      get: () => url,
    } as unknown as ConfigService);
    repository = new PrismaWorkspaceApproverRepository(prisma);
    queue = { add: jest.fn().mockResolvedValue({ id: 'queued' }) };
    service = new ApproversService(
      repository,
      new PrismaWorkspaceAccess(prisma),
      new BullmqChainSyncAdapter(
        new PrismaChainSyncJobStore(prisma),
        queue as unknown as Queue,
      ),
    );

    await prisma.workspace.create({
      data: { id: workspaceId, name: 'Approver database test' },
    });
    await prisma.workspaceMembership.createMany({
      data: [
        { workspaceId, userSubject: owner, role: 'OWNER' },
        { workspaceId, userSubject: admin, role: 'ADMIN' },
      ],
    });
  });

  beforeEach(async () => {
    queue.add.mockClear();
    await prisma.workspaceApprover.deleteMany({ where: { workspaceId } });
    await prisma.workspaceApprovalSetting.deleteMany({
      where: { workspaceId },
    });
    await prisma.workspaceApproverChange.deleteMany({ where: { workspaceId } });
    await prisma.chainSyncJob.deleteMany({ where: { workspaceId } });
  });

  afterAll(async () => {
    // Approver tables are not foreign-keyed to workspaces, so clear them explicitly.
    await prisma.workspaceApprover.deleteMany({ where: { workspaceId } });
    await prisma.workspaceApprovalSetting.deleteMany({
      where: { workspaceId },
    });
    await prisma.workspaceApproverChange.deleteMany({ where: { workspaceId } });
    await prisma.chainSyncJob.deleteMany({ where: { workspaceId } });
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
    await prisma.$disconnect();
  });

  async function counts() {
    return {
      approvers: await prisma.workspaceApprover.count({
        where: { workspaceId },
      }),
      setting: await prisma.workspaceApprovalSetting.count({
        where: { workspaceId },
      }),
      audit: await prisma.workspaceApproverChange.count({
        where: { workspaceId },
      }),
      chainJobs: await prisma.chainSyncJob.count({ where: { workspaceId } }),
    };
  }

  it('stores the set, the threshold, an audit row and one pending reconcile job', async () => {
    const result = await service.replaceApproverSet({
      workspaceId,
      userSubject: owner,
      approvers: [approverB, approverA],
      threshold: 2,
    });
    const expected = [getAddress(approverA), getAddress(approverB)].sort();

    expect(
      [
        ...(await service.getApproverSet({ workspaceId, userSubject: owner }))
          .approvers,
      ].sort(),
    ).toEqual(expected);
    expect(result.set.threshold).toBe(2);

    const [audit] = await prisma.workspaceApproverChange.findMany({
      where: { workspaceId },
    });
    expect(audit).toMatchObject({
      actorSubject: owner,
      threshold: 2,
    });
    expect([...audit.approvers].sort()).toEqual(expected);

    const jobs = await prisma.chainSyncJob.findMany({ where: { workspaceId } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      id: result.chainSyncJob.id,
      entityType: 'WORKSPACE',
      entityId: workspaceId,
      operation: 'SET_WORKSPACE_APPROVERS',
      status: 'PENDING',
    });
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(queue.add).toHaveBeenCalledWith(
      'apply',
      { syncJobId: jobs[0].id },
      expect.objectContaining({ jobId: jobs[0].id }),
    );
  });

  it('deactivates an approver left out of the set and keeps its row', async () => {
    await service.replaceApproverSet({
      workspaceId,
      userSubject: owner,
      approvers: [approverA, approverB],
      threshold: 1,
    });
    await service.replaceApproverSet({
      workspaceId,
      userSubject: owner,
      approvers: [approverA],
      threshold: 1,
    });

    const rows = await prisma.workspaceApprover.findMany({
      where: { workspaceId },
    });
    expect(
      Object.fromEntries(rows.map((row) => [row.address, row.active])),
    ).toEqual({
      [getAddress(approverA)]: true,
      [getAddress(approverB)]: false,
    });
    expect(
      (await service.getApproverSet({ workspaceId, userSubject: owner }))
        .approvers,
    ).toEqual([getAddress(approverA)]);
  });

  it('audits a no-op replacement too, with the actor who made it', async () => {
    const input = {
      workspaceId,
      userSubject: owner,
      approvers: [approverA],
      threshold: 1,
    };
    await service.replaceApproverSet(input);
    await service.replaceApproverSet(input);

    const audit = await prisma.workspaceApproverChange.findMany({
      where: { workspaceId },
    });
    expect(audit.map((row) => row.actorSubject)).toEqual([owner, owner]);
  });

  it('supersedes the earlier reconcile job when the set changes again', async () => {
    const first = await service.replaceApproverSet({
      workspaceId,
      userSubject: owner,
      approvers: [approverA],
      threshold: 1,
    });
    const second = await service.replaceApproverSet({
      workspaceId,
      userSubject: owner,
      approvers: [approverA, approverB],
      threshold: 2,
    });

    await expect(
      prisma.chainSyncJob.findUnique({ where: { id: first.chainSyncJob.id } }),
    ).resolves.toMatchObject({ status: 'SUPERSEDED' });
    await expect(
      prisma.chainSyncJob.findUnique({ where: { id: second.chainSyncJob.id } }),
    ).resolves.toMatchObject({ status: 'PENDING' });
  });

  it('writes nothing when an ADMIN tries to replace the set', async () => {
    await expect(
      service.replaceApproverSet({
        workspaceId,
        userSubject: admin,
        approvers: [approverA],
        threshold: 1,
      }),
    ).rejects.toMatchObject({ code: ErrorCodes.WORKSPACE_ROLE_DENIED });

    await expect(counts()).resolves.toEqual({
      approvers: 0,
      setting: 0,
      audit: 0,
      chainJobs: 0,
    });
    expect(queue.add).not.toHaveBeenCalled();
  });

  it('writes nothing when the requested set is invalid', async () => {
    const error = await service
      .replaceApproverSet({
        workspaceId,
        userSubject: owner,
        approvers: [approverA],
        threshold: 2,
      })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe(ErrorCodes.VALIDATION_ERROR);
    await expect(counts()).resolves.toEqual({
      approvers: 0,
      setting: 0,
      audit: 0,
      chainJobs: 0,
    });
  });

  it('rolls back the whole set when the audit row cannot be written', async () => {
    // Postgres rejects a NUL byte in text, so the audit insert fails after the
    // approver and threshold writes have already run inside the transaction.
    await expect(
      repository.replaceApproverSet({
        workspaceId,
        actorSubject: 'bad\u0000actor',
        approvers: [approverA],
        threshold: 1,
      }),
    ).rejects.toThrow();

    await expect(counts()).resolves.toEqual({
      approvers: 0,
      setting: 0,
      audit: 0,
      chainJobs: 0,
    });
  });
});
