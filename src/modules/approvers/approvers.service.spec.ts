import { getAddress } from 'ethers';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { RecordingChainSyncAdapter } from '../chain-sync/infrastructure/recording-chain-sync.adapter';
import type { WorkspaceAccess } from '../identity/ports/workspace-access.port';
import {
  roleAllows,
  type WorkspacePermission,
  type WorkspaceRoleName,
} from '../identity/workspace-permissions';
import { ApproversService } from './approvers.service';
import { InMemoryWorkspaceApproverRepository } from './infrastructure/in-memory-workspace-approver.repository';

const workspaceId = 'ws_1';
const owner = 'owner-subject';
const admin = 'admin-subject';
const approverA = '0x00000000000000000000000000000000000000a1';
const approverB = '0x00000000000000000000000000000000000000b2';

describe('ApproversService', () => {
  let repository: InMemoryWorkspaceApproverRepository;
  let chainSync: RecordingChainSyncAdapter;
  let service: ApproversService;

  beforeEach(() => {
    repository = new InMemoryWorkspaceApproverRepository();
    chainSync = new RecordingChainSyncAdapter();
    service = new ApproversService(repository, roleBasedAccess(), chainSync);
  });

  it('lets an OWNER replace the set, stores it canonically and enqueues one reconcile', async () => {
    const result = await service.replaceApproverSet({
      workspaceId,
      userSubject: owner,
      approvers: [approverB, approverA.toUpperCase().replace('0X', '0x')],
      threshold: 2,
    });

    expect(result.set).toEqual({
      workspaceId,
      threshold: 2,
      approvers: [getAddress(approverA), getAddress(approverB)].sort(),
    });
    expect(result.chainSyncJob.operation).toBe('SET_WORKSPACE_APPROVERS');
    expect(chainSync.approverCalls).toEqual([{ workspaceId }]);
    expect(repository.changes(workspaceId)).toEqual([
      {
        workspaceId,
        actorSubject: owner,
        approvers: [getAddress(approverA), getAddress(approverB)].sort(),
        threshold: 2,
      },
    ]);
  });

  it('audits every replacement with its actor, including a no-op replacement', async () => {
    const input = {
      workspaceId,
      userSubject: owner,
      approvers: [approverA],
      threshold: 1,
    };
    await service.replaceApproverSet(input);
    await service.replaceApproverSet(input);

    expect(
      repository.changes(workspaceId).map((row) => row.actorSubject),
    ).toEqual([owner, owner]);
  });

  it('deactivates an approver that is left out of the new set', async () => {
    await service.replaceApproverSet({
      workspaceId,
      userSubject: owner,
      approvers: [approverA, approverB],
      threshold: 1,
    });

    const result = await service.replaceApproverSet({
      workspaceId,
      userSubject: owner,
      approvers: [approverA],
      threshold: 1,
    });

    expect(result.set.approvers).toEqual([getAddress(approverA)]);
    expect(repository.allRows(workspaceId)).toEqual(
      expect.arrayContaining([
        { address: getAddress(approverB), active: false },
      ]),
    );
  });

  it('lets an OWNER read the active set and threshold', async () => {
    await service.replaceApproverSet({
      workspaceId,
      userSubject: owner,
      approvers: [approverA],
      threshold: 1,
    });

    await expect(
      service.getApproverSet({ workspaceId, userSubject: owner }),
    ).resolves.toEqual({
      workspaceId,
      threshold: 1,
      approvers: [getAddress(approverA)],
    });
  });

  it('refuses an ADMIN to write, without persisting or enqueuing anything', async () => {
    await expect(
      service.replaceApproverSet({
        workspaceId,
        userSubject: admin,
        approvers: [approverA],
        threshold: 1,
      }),
    ).rejects.toMatchObject({ code: ErrorCodes.WORKSPACE_ROLE_DENIED });

    expect(repository.allRows(workspaceId)).toEqual([]);
    expect(repository.changes(workspaceId)).toEqual([]);
    expect(chainSync.approverCalls).toEqual([]);
  });

  it('refuses an ADMIN to read the approver set', async () => {
    await expect(
      service.getApproverSet({ workspaceId, userSubject: admin }),
    ).rejects.toMatchObject({ code: ErrorCodes.WORKSPACE_ROLE_DENIED });
  });

  it('checks permission before validation, so a denied caller learns nothing about the rules', async () => {
    await expect(
      service.replaceApproverSet({
        workspaceId,
        userSubject: admin,
        approvers: ['not-an-address'],
        threshold: 9,
      }),
    ).rejects.toMatchObject({ code: ErrorCodes.WORKSPACE_ROLE_DENIED });
  });

  it.each([
    [
      'a threshold above the approver count',
      { approvers: [approverA], threshold: 2 },
    ],
    [
      'a duplicate approver',
      {
        approvers: [approverA, approverA.toUpperCase().replace('0X', '0x')],
        threshold: 1,
      },
    ],
    [
      'the zero address',
      {
        approvers: ['0x0000000000000000000000000000000000000000'],
        threshold: 1,
      },
    ],
  ])(
    'rejects %s as a validation error and persists nothing',
    async (_label, input) => {
      const error = await service
        .replaceApproverSet({ workspaceId, userSubject: owner, ...input })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(AppError);
      expect((error as AppError).code).toBe(ErrorCodes.VALIDATION_ERROR);
      expect((error as AppError).httpStatus).toBe(400);
      expect(repository.allRows(workspaceId)).toEqual([]);
      expect(chainSync.approverCalls).toEqual([]);
    },
  );
});

/** Real role table: OWNER may manage approvers, ADMIN may not. */
function roleBasedAccess(): WorkspaceAccess {
  const roles: Record<string, WorkspaceRoleName> = {
    [owner]: 'OWNER',
    [admin]: 'ADMIN',
  };
  return {
    assertMember: async () => undefined,
    assertCan: async (
      userSubject: string,
      _workspaceId: string,
      permission: WorkspacePermission,
    ) => {
      const role = roles[userSubject];
      if (!role || !roleAllows(role, permission)) {
        throw new AppError(
          ErrorCodes.WORKSPACE_ROLE_DENIED,
          'role does not allow this action',
          403,
        );
      }
    },
  };
}
