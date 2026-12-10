jest.mock('../../infrastructure/database/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { InMemoryWorkspaceAccess } from '../identity/in-memory-workspace-access';
import { WorkspaceRoles } from '../identity/workspace-permissions';
import { MembershipsService } from './memberships.service';
import { pendingSubjectForEmail } from './pending-subject';

type Row = {
  id: string;
  workspaceId: string;
  userSubject: string;
  email: string | null;
  role: string;
  createdAt: Date;
};

function createHarness(workspaceLimit?: number) {
  const workspaces = new Map<string, { id: string; name: string }>();
  const memberships = new Map<string, Row>();
  let seq = 0;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const prisma: any = {
    workspace: {
      create: async ({ data }: { data: { name: string } }) => {
        const id = `ws_${++seq}`;
        const row = { id, name: data.name };
        workspaces.set(id, row);
        return row;
      },
    },
    workspaceMembership: {
      create: async ({
        data,
      }: {
        data: {
          workspaceId: string;
          userSubject: string;
          email: string | null;
          role: string;
        };
      }) => {
        const row: Row = {
          id: `mem_${++seq}`,
          workspaceId: data.workspaceId,
          userSubject: data.userSubject,
          email: data.email,
          role: data.role,
          createdAt: new Date(),
        };
        memberships.set(row.id, row);
        return row;
      },
      findMany: async ({
        where,
        include,
      }: {
        where: Record<string, unknown>;
        include?: { workspace: { select: { id: true; name: true } } };
      }) => {
        let rows = [...memberships.values()];
        if (typeof where.userSubject === 'string') {
          rows = rows.filter((row) => row.userSubject === where.userSubject);
        }
        if (typeof where.workspaceId === 'string') {
          rows = rows.filter((row) => row.workspaceId === where.workspaceId);
        }
        if (where.role === WorkspaceRoles.OWNER) {
          rows = rows.filter((row) => row.role === WorkspaceRoles.OWNER);
        }
        if (where.OR && Array.isArray(where.OR)) {
          rows = rows.filter((row) =>
            (where.OR as Array<Record<string, string>>).some((clause) =>
              Object.entries(clause).every(
                ([key, value]) =>
                  row[key as keyof Row] === (value as unknown as never),
              ),
            ),
          );
        }
        if (include?.workspace) {
          return rows.map((row) => ({
            ...row,
            workspace: workspaces.get(row.workspaceId)!,
          }));
        }
        return rows;
      },
      findFirst: async ({
        where,
      }: {
        where: {
          id?: string;
          workspaceId?: string;
          OR?: Array<Record<string, string>>;
        };
      }) => {
        let rows = [...memberships.values()];
        if (where.workspaceId) {
          rows = rows.filter((row) => row.workspaceId === where.workspaceId);
        }
        if (where.id) {
          rows = rows.filter((row) => row.id === where.id);
        }
        if (where.OR) {
          rows = rows.filter((row) =>
            where.OR!.some((clause) =>
              Object.entries(clause).every(
                ([key, value]) => row[key as keyof Row] === value,
              ),
            ),
          );
        }
        return rows[0] ?? null;
      },
      findUnique: async ({
        where,
      }: {
        where: {
          workspaceId_userSubject?: {
            workspaceId: string;
            userSubject: string;
          };
        };
      }) => {
        const key = where.workspaceId_userSubject;
        if (!key) return null;
        return (
          [...memberships.values()].find(
            (row) =>
              row.workspaceId === key.workspaceId &&
              row.userSubject === key.userSubject,
          ) ?? null
        );
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<Row>;
      }) => {
        const row = memberships.get(where.id)!;
        const next = { ...row, ...data };
        memberships.set(where.id, next);
        return next;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        memberships.delete(where.id);
      },
      count: async ({
        where,
      }: {
        where: { userSubject: string; role: string };
      }) =>
        [...memberships.values()].filter(
          (row) =>
            row.userSubject === where.userSubject && row.role === where.role,
        ).length,
    },
    // Advisory lock: serialises creates per person in Postgres; a no-op here.
    $executeRaw: async () => 0,
    $transaction: async <T>(fn: (tx: typeof prisma) => Promise<T>) =>
      fn(prisma),
  };

  const access = new InMemoryWorkspaceAccess();
  const service = new MembershipsService(
    prisma as never,
    access,
    workspaceLimit,
  );

  return { service, access, memberships, workspaces };
}

describe('MembershipsService', () => {
  it('creates a workspace with the caller as OWNER', async () => {
    const { service } = createHarness();
    const workspace = await service.createWorkspace({
      userSubject: 'auth0|owner',
      email: 'Owner@Example.com',
      name: ' Northwind ',
    });
    expect(workspace).toEqual({
      id: expect.any(String),
      name: 'Northwind',
      role: WorkspaceRoles.OWNER,
    });
  });

  it('adds a pending email member and binds on list', async () => {
    const { service, access } = createHarness();
    const workspace = await service.createWorkspace({
      userSubject: 'auth0|owner',
      name: 'Ops',
    });
    access.seed({
      workspaceId: workspace.id,
      userSubject: 'auth0|owner',
      role: WorkspaceRoles.OWNER,
    });

    const pending = await service.addMember({
      workspaceId: workspace.id,
      actorSubject: 'auth0|owner',
      email: 'Ada@Example.com',
      role: WorkspaceRoles.DEVELOPER,
    });
    expect(pending.status).toBe('pending');
    expect(pending.userSubject).toBeNull();
    expect(pending.email).toBe('ada@example.com');

    const beforeBind = await service.listMyWorkspaces({
      userSubject: 'auth0|ada',
    });
    expect(beforeBind).toEqual([]);

    const afterBind = await service.listMyWorkspaces({
      userSubject: 'auth0|ada',
      email: 'ada@example.com',
    });
    expect(afterBind).toEqual([
      {
        id: workspace.id,
        name: 'Ops',
        role: WorkspaceRoles.DEVELOPER,
      },
    ]);
  });

  it('refuses removing the last active OWNER', async () => {
    const { service, access, memberships } = createHarness();
    const workspace = await service.createWorkspace({
      userSubject: 'auth0|owner',
      name: 'Solo',
    });
    access.seed({
      workspaceId: workspace.id,
      userSubject: 'auth0|owner',
      role: WorkspaceRoles.OWNER,
    });
    const ownerRow = [...memberships.values()].find(
      (row) => row.userSubject === 'auth0|owner',
    )!;

    await expect(
      service.removeMember({
        workspaceId: workspace.id,
        actorSubject: 'auth0|owner',
        membershipId: ownerRow.id,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.MEMBERSHIP_LAST_OWNER,
    } satisfies Partial<AppError>);
  });

  it('uses pending subject helper for email-only adds', () => {
    expect(pendingSubjectForEmail('a@b.com')).toBe('pending:email:a@b.com');
  });

  async function ownedWorkspace() {
    const harness = createHarness();
    const workspace = await harness.service.createWorkspace({
      userSubject: 'auth0|owner',
      name: 'Ops',
    });
    harness.access.seed({
      workspaceId: workspace.id,
      userSubject: 'auth0|owner',
      role: WorkspaceRoles.OWNER,
    });
    return { ...harness, workspace };
  }

  it('rejects inviting the same email twice (case-insensitive)', async () => {
    const { service, workspace } = await ownedWorkspace();
    await service.addMember({
      workspaceId: workspace.id,
      actorSubject: 'auth0|owner',
      email: 'ada@example.com',
      role: WorkspaceRoles.DEVELOPER,
    });
    await expect(
      service.addMember({
        workspaceId: workspace.id,
        actorSubject: 'auth0|owner',
        email: ' ADA@example.com ',
        role: WorkspaceRoles.REVIEWER,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.MEMBERSHIP_CONFLICT,
    } satisfies Partial<AppError>);
  });

  it('rejects inviting an email whose membership is already bound', async () => {
    const { service, workspace } = await ownedWorkspace();
    await service.addMember({
      workspaceId: workspace.id,
      actorSubject: 'auth0|owner',
      email: 'ada@example.com',
      role: WorkspaceRoles.DEVELOPER,
    });
    // First login binds auth0|ada to the pending row.
    await service.listMyWorkspaces({
      userSubject: 'auth0|ada',
      email: 'ada@example.com',
    });
    await expect(
      service.addMember({
        workspaceId: workspace.id,
        actorSubject: 'auth0|owner',
        email: 'ada@example.com',
        role: WorkspaceRoles.REVIEWER,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.MEMBERSHIP_CONFLICT,
    } satisfies Partial<AppError>);
  });

  it('always stores a pending subject derived from the email', async () => {
    const { service, workspace, memberships } = await ownedWorkspace();
    const view = await service.addMember({
      workspaceId: workspace.id,
      actorSubject: 'auth0|owner',
      email: 'Grace@Example.com',
      role: WorkspaceRoles.DEVELOPER,
    });
    expect(view.status).toBe('pending');
    const row = [...memberships.values()].find((r) => r.id === view.id)!;
    expect(row.userSubject).toBe(pendingSubjectForEmail('grace@example.com'));
  });
});

describe('MembershipsService workspace limit', () => {
  const owner = { userSubject: 'auth0|owner', email: 'owner@example.com' };

  async function createMany(
    service: MembershipsService,
    count: number,
  ): Promise<void> {
    for (let i = 0; i < count; i += 1) {
      await service.createWorkspace({ ...owner, name: `WS ${i}` });
    }
  }

  it('defaults to 10 owned workspaces', async () => {
    const { service } = createHarness();
    await createMany(service, 10);
    await expect(
      service.createWorkspace({ ...owner, name: 'Eleventh' }),
    ).rejects.toMatchObject({
      code: ErrorCodes.WORKSPACE_LIMIT_REACHED,
      httpStatus: 409,
    });
  });

  it('creates nothing once the limit is reached', async () => {
    const { service, workspaces } = createHarness(2);
    await createMany(service, 2);
    await expect(
      service.createWorkspace({ ...owner, name: 'Third' }),
    ).rejects.toBeInstanceOf(AppError);
    expect(workspaces.size).toBe(2);
  });

  it('explains the limit and the next step', async () => {
    const { service } = createHarness(1);
    await createMany(service, 1);
    await expect(
      service.createWorkspace({ ...owner, name: 'Second' }),
    ).rejects.toThrow(
      'You own 1 workspace, the most allowed. Contact support to raise the limit.',
    );
  });

  it('does not count workspaces the person only joined by invite', async () => {
    const { service, memberships } = createHarness(1);
    memberships.set('mem_joined', {
      id: 'mem_joined',
      workspaceId: 'ws_other',
      userSubject: owner.userSubject,
      email: owner.email,
      role: WorkspaceRoles.DEVELOPER,
      createdAt: new Date(),
    });
    await expect(
      service.createWorkspace({ ...owner, name: 'Mine' }),
    ).resolves.toMatchObject({ role: WorkspaceRoles.OWNER });
  });

  it('counts per person', async () => {
    const { service } = createHarness(1);
    await createMany(service, 1);
    await expect(
      service.createWorkspace({
        userSubject: 'auth0|someone-else',
        name: 'Theirs',
      }),
    ).resolves.toMatchObject({ name: 'Theirs' });
  });

  it('reports owned and limit', async () => {
    const { service } = createHarness(5);
    await createMany(service, 2);
    await expect(
      service.workspaceQuota({ userSubject: owner.userSubject }),
    ).resolves.toEqual({ owned: 2, limit: 5 });
  });
});
