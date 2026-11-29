import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../src/infrastructure/database/prisma.service';
import { PrismaProviderRepository } from '../../src/modules/providers/infrastructure/prisma-provider.repository';
import { testDatabaseUrl } from './test-database';

const workspaceId = `ws_db_${randomUUID()}`;
const actor = 'user_admin';
/** Postgres rejects a NUL byte in text, so the audit insert fails for real. */
const unwritableActor = 'bad\u0000actor';
const parallel = 8;

describe('PrismaProviderRepository (database)', () => {
  let prisma: PrismaService;
  let repo: PrismaProviderRepository;
  let providerId: string;

  beforeAll(async () => {
    const url = testDatabaseUrl();
    prisma = new PrismaService({
      get: () => url,
    } as unknown as ConfigService);
    repo = new PrismaProviderRepository(prisma);
    const provider = await repo.createProvider({ workspaceId, name: 'Acme' });
    providerId = provider.id;
    // Open the pool up front, so the parallel tests really run in parallel.
    await Promise.all(
      Array.from(
        { length: parallel },
        () => prisma.$queryRaw`SELECT pg_sleep(0.05)::text`,
      ),
    );
  });

  afterAll(async () => {
    // Services and their events are removed by the cascade.
    await prisma.provider.deleteMany({ where: { workspaceId } });
    await prisma.$disconnect();
  });

  function register(actorSubject = actor, externalKey: string = randomUUID()) {
    return repo.createService({
      workspaceId,
      providerId,
      externalKey,
      name: 'Feed',
      payTo: '0x00000000000000000000000000000000000000b2',
      network: 'eip155:84532',
      category: 'data',
      actorSubject,
    });
  }

  async function history(serviceId: string) {
    const events = await repo.listServiceEvents(workspaceId, serviceId);
    if (!events) {
      throw new Error('service not found');
    }
    return events;
  }

  it('records each change with its actor, newest first', async () => {
    const { id } = await register();
    await repo.updateServiceDetails(workspaceId, id, { name: 'New' }, actor);
    await repo.setServiceStatus(workspaceId, id, 'PAUSED', actor);
    await repo.setServiceStatus(workspaceId, id, 'ACTIVE', actor);

    const events = await history(id);

    expect(events.map((event) => event.action)).toEqual([
      'RESUMED',
      'PAUSED',
      'UPDATED',
      'REGISTERED',
    ]);
    expect(events.every((event) => event.actorSubject === actor)).toBe(true);
    expect(events[0].changes).toBeNull();
    expect(events[2].changes).toEqual({ name: { from: 'Feed', to: 'New' } });
    expect(events[3].changes).toEqual({ name: 'Feed', category: 'data' });
  });

  it('writes nothing for a change that changes nothing', async () => {
    const { id } = await register();
    await repo.updateServiceDetails(workspaceId, id, { name: 'Feed' }, actor);
    await repo.setServiceStatus(workspaceId, id, 'ACTIVE', actor);

    expect(await history(id)).toHaveLength(1);
  });

  it('does not find a service from another workspace', async () => {
    const { id } = await register();

    await expect(
      repo.setServiceStatus('ws_someone_else', id, 'PAUSED', actor),
    ).resolves.toBeNull();
    await expect(
      repo.updateServiceDetails('ws_someone_else', id, { name: 'X' }, actor),
    ).resolves.toBeNull();
    await expect(
      repo.listServiceEvents('ws_someone_else', id),
    ).resolves.toBeNull();
    expect(await history(id)).toHaveLength(1);
  });

  describe('when the audit event cannot be written', () => {
    it('does not register the service', async () => {
      const externalKey = randomUUID();

      await expect(register(unwritableActor, externalKey)).rejects.toThrow();

      await expect(
        repo.findServiceByExternalKey(workspaceId, externalKey),
      ).resolves.toBeNull();
    });

    it('does not apply the edit', async () => {
      const { id } = await register();

      await expect(
        repo.updateServiceDetails(
          workspaceId,
          id,
          { name: 'New' },
          unwritableActor,
        ),
      ).rejects.toThrow();

      const service = await repo.findServiceById(workspaceId, id);
      expect(service?.name).toBe('Feed');
    });

    it('does not apply the pause', async () => {
      const { id } = await register();

      await expect(
        repo.setServiceStatus(workspaceId, id, 'PAUSED', unwritableActor),
      ).rejects.toThrow();

      const service = await repo.findServiceById(workspaceId, id);
      expect(service?.status).toBe('ACTIVE');
    });
  });

  describe('when changes to one service arrive at the same moment', () => {
    it('records a repeated pause once', async () => {
      const { id } = await register();

      await Promise.all(
        Array.from({ length: parallel }, () =>
          repo.setServiceStatus(workspaceId, id, 'PAUSED', actor),
        ),
      );

      const actions = (await history(id)).map((event) => event.action);
      expect(actions).toEqual(['PAUSED', 'REGISTERED']);
    });

    it('records a repeated edit once', async () => {
      const { id } = await register();

      await Promise.all(
        Array.from({ length: parallel }, () =>
          repo.updateServiceDetails(workspaceId, id, { name: 'New' }, actor),
        ),
      );

      const actions = (await history(id)).map((event) => event.action);
      expect(actions).toEqual(['UPDATED', 'REGISTERED']);
    });

    it('keeps each old value equal to the previous new value', async () => {
      const { id } = await register();

      await Promise.all(
        Array.from({ length: parallel }, (_, index) =>
          repo.updateServiceDetails(
            workspaceId,
            id,
            { name: `Feed ${index}` },
            actor,
          ),
        ),
      );

      const renames = (await history(id))
        .reverse()
        .slice(1)
        .map((event) => event.changes as { name: Rename });
      expect(renames).toHaveLength(parallel);
      expect(renames.map((change) => change.name.from)).toEqual([
        'Feed',
        ...renames.slice(0, -1).map((change) => change.name.to),
      ]);
      const service = await repo.findServiceById(workspaceId, id);
      expect(service?.name).toBe(renames.at(-1)?.name.to);
    });
  });
});

interface Rename {
  from: string;
  to: string;
}
