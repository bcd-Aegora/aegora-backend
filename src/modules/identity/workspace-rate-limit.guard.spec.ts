import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  ThrottlerException,
  ThrottlerStorageService,
  type ThrottlerModuleOptions,
} from '@nestjs/throttler';
import type { AuthenticatedRequest } from './oidc-auth.guard';
import type { WorkspaceAccess } from './ports/workspace-access.port';
import { workspaceRateLimitOptions } from './workspace-rate-limit.config';
import { WorkspaceRateLimitGuard } from './workspace-rate-limit.guard';

const LIMIT = 2;
const options: ThrottlerModuleOptions = {
  throttlers: [{ ttl: 60_000, limit: LIMIT }],
};

type FakeResponse = { header: jest.Mock; setHeader: jest.Mock };

const storages: ThrottlerStorageService[] = [];

afterEach(() => {
  for (const storage of storages.splice(0)) {
    storage.onApplicationShutdown();
  }
});

function membership(members: Record<string, string[]>): WorkspaceAccess {
  return {
    assertMember: jest.fn(async (subject: string, workspaceId: string) => {
      if (!members[subject]?.includes(workspaceId)) {
        throw new Error('not a member');
      }
    }),
    assertCan: jest.fn(),
  };
}

function createGuard(
  members: Record<string, string[]>,
  guardOptions: ThrottlerModuleOptions = options,
) {
  const storage = new ThrottlerStorageService();
  storages.push(storage);
  return new WorkspaceRateLimitGuard(
    guardOptions,
    storage,
    new Reflector(),
    membership(members),
  );
}

function callFrom(
  subject: string | null,
  workspaceId: string | null,
  method = 'POST',
): { context: ExecutionContext; res: FakeResponse } {
  const req = {
    method,
    url: '/preflight',
    headers: workspaceId ? { 'x-workspace-id': workspaceId } : {},
    user: subject ? { subject } : undefined,
  } as unknown as AuthenticatedRequest;
  const res: FakeResponse = { header: jest.fn(), setHeader: jest.fn() };
  const context = {
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => res,
    }),
    getHandler: () => function handler() {},
    getClass: () => class Controller {},
    getType: () => 'http',
  } as unknown as ExecutionContext;
  return { context, res };
}

describe('WorkspaceRateLimitGuard', () => {
  it('allows up to the limit per workspace, then returns 429 with Retry-After', async () => {
    const guard = createGuard({ alice: ['ws-1'] });

    for (let i = 0; i < LIMIT; i += 1) {
      const { context } = callFrom('alice', 'ws-1');
      await expect(guard.canActivate(context)).resolves.toBe(true);
    }

    const blocked = callFrom('alice', 'ws-1');
    await expect(guard.canActivate(blocked.context)).rejects.toBeInstanceOf(
      ThrottlerException,
    );
    const retryAfter = [
      ...blocked.res.header.mock.calls,
      ...blocked.res.setHeader.mock.calls,
    ].find(([name]) => name === 'Retry-After');
    expect(retryAfter).toBeDefined();
  });

  it('keeps a separate bucket for each workspace the caller belongs to', async () => {
    const guard = createGuard({ alice: ['ws-1', 'ws-2'] });

    for (let i = 0; i < LIMIT; i += 1) {
      await expect(
        guard.canActivate(callFrom('alice', 'ws-1').context),
      ).resolves.toBe(true);
    }
    await expect(
      guard.canActivate(callFrom('alice', 'ws-1').context),
    ).rejects.toBeInstanceOf(ThrottlerException);

    await expect(
      guard.canActivate(callFrom('alice', 'ws-2').context),
    ).resolves.toBe(true);
  });

  it('does not give a non-member a fresh bucket for each made-up workspace ID', async () => {
    const guard = createGuard({ alice: ['ws-1'] });

    await expect(
      guard.canActivate(callFrom('alice', 'made-up-1').context),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(callFrom('alice', 'made-up-2').context),
    ).resolves.toBe(true);
    await expect(
      guard.canActivate(callFrom('alice', 'made-up-3').context),
    ).rejects.toBeInstanceOf(ThrottlerException);
  });

  it('skips counting when no authenticated caller is set (public routes)', async () => {
    const guard = createGuard({});

    for (let i = 0; i < LIMIT + 3; i += 1) {
      await expect(
        guard.canActivate(callFrom(null, null).context),
      ).resolves.toBe(true);
    }
  });

  describe('separate read and write allowances', () => {
    const split = workspaceRateLimitOptions({
      readsPerMinute: '3',
      writesPerMinute: '2',
    });

    it('does not let reads use up the write allowance', async () => {
      const guard = createGuard({ alice: ['ws-1'] }, split);

      for (let i = 0; i < 3; i += 1) {
        await expect(
          guard.canActivate(callFrom('alice', 'ws-1', 'GET').context),
        ).resolves.toBe(true);
      }
      await expect(
        guard.canActivate(callFrom('alice', 'ws-1', 'GET').context),
      ).rejects.toBeInstanceOf(ThrottlerException);

      await expect(
        guard.canActivate(callFrom('alice', 'ws-1', 'POST').context),
      ).resolves.toBe(true);
    });

    it('still caps writes at their own limit, with the standard Retry-After', async () => {
      const guard = createGuard({ alice: ['ws-1'] }, split);

      for (let i = 0; i < 2; i += 1) {
        await expect(
          guard.canActivate(callFrom('alice', 'ws-1', 'PATCH').context),
        ).resolves.toBe(true);
      }
      const blocked = callFrom('alice', 'ws-1', 'DELETE');
      await expect(guard.canActivate(blocked.context)).rejects.toBeInstanceOf(
        ThrottlerException,
      );
      const headers = [
        ...blocked.res.header.mock.calls,
        ...blocked.res.setHeader.mock.calls,
      ].map(([name]) => name);
      expect(headers).toContain('Retry-After');

      await expect(
        guard.canActivate(callFrom('alice', 'ws-1', 'GET').context),
      ).resolves.toBe(true);
    });

    it('shares each allowance across everyone in the workspace', async () => {
      const guard = createGuard({ alice: ['ws-1'], bob: ['ws-1'] }, split);

      await expect(
        guard.canActivate(callFrom('alice', 'ws-1', 'POST').context),
      ).resolves.toBe(true);
      await expect(
        guard.canActivate(callFrom('bob', 'ws-1', 'POST').context),
      ).resolves.toBe(true);
      await expect(
        guard.canActivate(callFrom('alice', 'ws-1', 'POST').context),
      ).rejects.toBeInstanceOf(ThrottlerException);
    });
  });
});
