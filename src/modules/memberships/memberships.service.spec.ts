jest.mock('../../infrastructure/database/prisma.service', () => ({
  PrismaService: class PrismaService {},
}));

import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { InMemoryWorkspaceAccess } from '../identity/in-memory-workspace-access';
import { WorkspaceRoles } from '../identity/workspace-permissions';
import {
  INVITE_EMAIL_CAP_PER_WINDOW,
  INVITE_EMAIL_WINDOW_MS,
  MembershipsService,
} from './memberships.service';
import { pendingSubjectForEmail } from './pending-subject';
import type {
  InviteEmail,
  InviteEmailOutcome,
} from './ports/invite-notifier.port';

type Row = {
  id: string;
  workspaceId: string;
  userSubject: string;
  email: string | null;
  role: string;
  createdAt: Date;
};

function createHarness(
  inviteOutcome: InviteEmailOutcome = 'sent',
  workspaceLimit?: number,
) {
  const workspaces = new Map<string, { id: string; name: string }>();
  const memberships = new Map<string, Row>();
  const agentCounts = new Map<string, number>();
  let seq = 0;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const prisma: any = {
    agent: {
      count: async ({ where }: { where: { workspaceId: string } }) =>
        agentCounts.get(where.workspaceId) ?? 0,
    },
    workspace: {
      create: async ({ data }: { data: { name: string } }) => {
        const id = `ws_${++seq}`;
        const row = { id, name: data.name };
        workspaces.set(id, row);
        return row;
      },
      findUnique: async ({ where }: { where: { id: string } }) =>
        workspaces.get(where.id) ?? null,
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: { name: string };
      }) => {
        const existing = workspaces.get(where.id);
        if (!existing) throw new Error('Workspace not found');
        const updated = { ...existing, name: data.name };
        workspaces.set(where.id, updated);
        return updated;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        workspaces.delete(where.id);
        for (const [id, row] of memberships.entries()) {
          if (row.workspaceId === where.id) memberships.delete(id);
        }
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
          workspaceId?: string | { not: string };
          userSubject?: string;
          workspace?: { name: { equals: string; mode?: 'insensitive' } };
          OR?: Array<Record<string, string>>;
        };
      }) => {
        let rows = [...memberships.values()];
        if (typeof where.workspaceId === 'string') {
          rows = rows.filter((row) => row.workspaceId === where.workspaceId);
        } else if (where.workspaceId && 'not' in where.workspaceId) {
          rows = rows.filter(
            (row) =>
              row.workspaceId !== (where.workspaceId as { not: string }).not,
          );
        }
        if (where.userSubject) {
          rows = rows.filter((row) => row.userSubject === where.userSubject);
        }
        if (where.workspace?.name) {
          const target = where.workspace.name.equals;
          const insensitive = where.workspace.name.mode === 'insensitive';
          rows = rows.filter((row) => {
            const ws = workspaces.get(row.workspaceId);
            if (!ws) return false;
            return insensitive
              ? ws.name.toLowerCase() === target.toLowerCase()
              : ws.name === target;
          });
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
      // Two queries use count: recent invites in a workspace (invite email cap)
      // and workspaces a person owns (workspace limit).
      count: async ({
        where,
      }: {
        where:
          | {
              workspaceId: string;
              email: { not: null };
              createdAt: { gte: Date };
            }
          | { userSubject: string; role: string };
      }) =>
        [...memberships.values()].filter((row) =>
          'workspaceId' in where
            ? row.workspaceId === where.workspaceId &&
              row.email !== null &&
              row.createdAt >= where.createdAt.gte
            : row.userSubject === where.userSubject && row.role === where.role,
        ).length,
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
    },
    // Advisory lock: serialises creates per person in Postgres; a no-op here.
    $executeRaw: async () => 0,
    $transaction: async <T>(fn: (tx: typeof prisma) => Promise<T>) =>
      fn(prisma),
  };

  const access = new InMemoryWorkspaceAccess();
  const invites: InviteEmail[] = [];
  const notifier = {
    send: (invite: InviteEmail) => {
      invites.push(invite);
      return Promise.resolve(inviteOutcome);
    },
  };
  const service = new MembershipsService(
    prisma as never,
    access,
    notifier,
    workspaceLimit,
  );

  return { service, access, memberships, workspaces, invites, agentCounts };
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

  async function seedOwnedWorkspace(harness: ReturnType<typeof createHarness>) {
    const workspace = await harness.service.createWorkspace({
      userSubject: 'auth0|owner',
      name: 'Northwind',
    });
    harness.access.seed({
      workspaceId: workspace.id,
      userSubject: 'auth0|owner',
      role: WorkspaceRoles.OWNER,
    });
    return workspace;
  }

  it('emails an invite to the normalized address after adding by email', async () => {
    const harness = createHarness('sent');
    const workspace = await seedOwnedWorkspace(harness);

    const added = await harness.service.addMember({
      workspaceId: workspace.id,
      actorSubject: 'auth0|owner',
      email: ' Ada@Example.com ',
      role: WorkspaceRoles.DEVELOPER,
    });

    expect(added.inviteEmail).toBe('sent');
    expect(harness.invites).toEqual([
      {
        to: 'ada@example.com',
        workspaceName: 'Northwind',
        roleLabel: 'developer',
        roleSummary: 'Run test payments and connect services.',
      },
    ]);
  });

  it('keeps the membership and reports failed when the invite email fails', async () => {
    const harness = createHarness('failed');
    const workspace = await seedOwnedWorkspace(harness);

    const added = await harness.service.addMember({
      workspaceId: workspace.id,
      actorSubject: 'auth0|owner',
      email: 'ada@example.com',
      role: WorkspaceRoles.REVIEWER,
    });

    expect(added.inviteEmail).toBe('failed');
    expect(
      [...harness.memberships.values()].some(
        (row) => row.email === 'ada@example.com',
      ),
    ).toBe(true);
  });

  it('sends no invite when the actor lacks members:write', async () => {
    const harness = createHarness();
    const workspace = await seedOwnedWorkspace(harness);
    harness.access.seed({
      workspaceId: workspace.id,
      userSubject: 'auth0|dev',
      role: WorkspaceRoles.DEVELOPER,
    });

    await expect(
      harness.service.addMember({
        workspaceId: workspace.id,
        actorSubject: 'auth0|dev',
        email: 'ada@example.com',
        role: WorkspaceRoles.DEVELOPER,
      }),
    ).rejects.toBeInstanceOf(AppError);
    expect(harness.invites).toEqual([]);
  });

  it('uses the console role names in the invite email', async () => {
    const harness = createHarness();
    const workspace = await seedOwnedWorkspace(harness);

    await harness.service.addMember({
      workspaceId: workspace.id,
      actorSubject: 'auth0|owner',
      email: 'fin@example.com',
      role: WorkspaceRoles.ADMIN,
    });

    expect(harness.invites[0].roleLabel).toBe('finance admin');
    expect(harness.invites[0].roleSummary).toBe(
      'Set spending policies, approve payments and manage providers.',
    );
  });

  it('skips the email but still adds the member past the per-workspace cap', async () => {
    const harness = createHarness('sent');
    const workspace = await seedOwnedWorkspace(harness);

    for (let i = 0; i < INVITE_EMAIL_CAP_PER_WINDOW; i++) {
      const added = await harness.service.addMember({
        workspaceId: workspace.id,
        actorSubject: 'auth0|owner',
        email: `person${i}@example.com`,
        role: WorkspaceRoles.DEVELOPER,
      });
      expect(added.inviteEmail).toBe('sent');
    }

    const overCap = await harness.service.addMember({
      workspaceId: workspace.id,
      actorSubject: 'auth0|owner',
      email: 'one-too-many@example.com',
      role: WorkspaceRoles.DEVELOPER,
    });

    expect(overCap.inviteEmail).toBe('skipped');
    expect(overCap.status).toBe('pending');
    expect(harness.invites).toHaveLength(INVITE_EMAIL_CAP_PER_WINDOW);
  });

  it('does not count invites older than the rolling window toward the cap', async () => {
    const harness = createHarness('sent');
    const workspace = await seedOwnedWorkspace(harness);
    const old = new Date(Date.now() - INVITE_EMAIL_WINDOW_MS - 60_000);
    for (let i = 0; i < INVITE_EMAIL_CAP_PER_WINDOW + 5; i++) {
      harness.memberships.set(`old_${i}`, {
        id: `old_${i}`,
        workspaceId: workspace.id,
        userSubject: pendingSubjectForEmail(`old${i}@example.com`),
        email: `old${i}@example.com`,
        role: WorkspaceRoles.DEVELOPER,
        createdAt: old,
      });
    }

    const added = await harness.service.addMember({
      workspaceId: workspace.id,
      actorSubject: 'auth0|owner',
      email: 'fresh@example.com',
      role: WorkspaceRoles.DEVELOPER,
    });

    expect(added.inviteEmail).toBe('sent');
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
    const { service, workspaces } = createHarness('sent', 2);
    await createMany(service, 2);
    await expect(
      service.createWorkspace({ ...owner, name: 'Third' }),
    ).rejects.toBeInstanceOf(AppError);
    expect(workspaces.size).toBe(2);
  });

  it('explains the limit and the next step', async () => {
    const { service } = createHarness('sent', 1);
    await createMany(service, 1);
    await expect(
      service.createWorkspace({ ...owner, name: 'Second' }),
    ).rejects.toThrow(
      'You own 1 workspace, the most allowed. Contact support to raise the limit.',
    );
  });

  it('does not count workspaces the person only joined by invite', async () => {
    const { service, memberships } = createHarness('sent', 1);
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
    const { service } = createHarness('sent', 1);
    await createMany(service, 1);
    await expect(
      service.createWorkspace({
        userSubject: 'auth0|someone-else',
        name: 'Theirs',
      }),
    ).resolves.toMatchObject({ name: 'Theirs' });
  });

  it('reports owned and limit', async () => {
    const { service } = createHarness('sent', 5);
    await createMany(service, 2);
    await expect(
      service.workspaceQuota({ userSubject: owner.userSubject }),
    ).resolves.toEqual({ owned: 2, limit: 5 });
  });

  it('rejects duplicate workspace names for the same user (case-insensitive)', async () => {
    const { service, workspaces } = createHarness('sent', 5);
    await service.createWorkspace({ ...owner, name: 'QuantFin' });

    await expect(
      service.createWorkspace({ ...owner, name: 'QuantFin' }),
    ).rejects.toMatchObject({
      code: ErrorCodes.WORKSPACE_NAME_TAKEN,
      httpStatus: 409,
    });

    await expect(
      service.createWorkspace({ ...owner, name: '  quantfin  ' }),
    ).rejects.toMatchObject({
      code: ErrorCodes.WORKSPACE_NAME_TAKEN,
      httpStatus: 409,
    });

    expect(workspaces.size).toBe(1);
  });

  it('allows different users to use the same workspace name', async () => {
    const { service, workspaces } = createHarness('sent', 5);
    await service.createWorkspace({ ...owner, name: 'QuantFin' });

    await expect(
      service.createWorkspace({
        userSubject: 'auth0|someone-else',
        name: 'QuantFin',
      }),
    ).resolves.toMatchObject({ name: 'QuantFin' });

    expect(workspaces.size).toBe(2);
  });

  it('renames a workspace and rejects duplicate names', async () => {
    const { service, access } = createHarness('sent', 5);
    const first = await service.createWorkspace({ ...owner, name: 'QuantFin' });
    const second = await service.createWorkspace({
      ...owner,
      name: 'Treasury',
    });
    access.seed({
      workspaceId: first.id,
      userSubject: owner.userSubject,
      role: WorkspaceRoles.OWNER,
    });
    access.seed({
      workspaceId: second.id,
      userSubject: owner.userSubject,
      role: WorkspaceRoles.OWNER,
    });

    await expect(
      service.renameWorkspace({
        workspaceId: second.id,
        actorSubject: owner.userSubject,
        name: 'quantfin',
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.WORKSPACE_NAME_TAKEN,
      httpStatus: 409,
    });

    await expect(
      service.renameWorkspace({
        workspaceId: second.id,
        actorSubject: owner.userSubject,
        name: 'Treasury Ops',
      }),
    ).resolves.toMatchObject({ id: second.id, name: 'Treasury Ops' });
  });

  it('deletes an empty workspace and refuses when agents exist', async () => {
    const { service, access, workspaces, agentCounts } = createHarness(
      'sent',
      5,
    );
    const ws = await service.createWorkspace({ ...owner, name: 'TempWS' });
    access.seed({
      workspaceId: ws.id,
      userSubject: owner.userSubject,
      role: WorkspaceRoles.OWNER,
    });

    agentCounts.set(ws.id, 1);
    await expect(
      service.deleteWorkspace({
        workspaceId: ws.id,
        actorSubject: owner.userSubject,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.WORKSPACE_NOT_EMPTY,
      httpStatus: 409,
    });
    expect(workspaces.has(ws.id)).toBe(true);

    agentCounts.set(ws.id, 0);
    await expect(
      service.deleteWorkspace({
        workspaceId: ws.id,
        actorSubject: owner.userSubject,
      }),
    ).resolves.toBeUndefined();
    expect(workspaces.has(ws.id)).toBe(false);
  });
});
