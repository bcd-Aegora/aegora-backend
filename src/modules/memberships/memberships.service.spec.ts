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

function createHarness() {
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
    },
    $transaction: async <T>(fn: (tx: typeof prisma) => Promise<T>) => fn(prisma),
  };

  const access = new InMemoryWorkspaceAccess();
  const service = new MembershipsService(
    prisma as never,
    access,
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
});
