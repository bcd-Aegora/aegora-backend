import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { RecordingChainSyncAdapter } from '../chain-sync/infrastructure/recording-chain-sync.adapter';
import { InMemoryWorkspaceAccess } from '../identity/in-memory-workspace-access';
import { AgentsService } from './agents.service';
import { AgentStatuses } from './domain/agent-status';
import { InMemoryAgentRepository } from './infrastructure/in-memory-agent.repository';

describe('AgentsService', () => {
  const workspaceId = 'ws_1';
  const otherWorkspaceId = 'ws_2';
  const userSubject = 'user-1';

  let agents: InMemoryAgentRepository;
  let workspaceAccess: InMemoryWorkspaceAccess;
  let chainSync: RecordingChainSyncAdapter;
  let service: AgentsService;

  beforeEach(() => {
    agents = new InMemoryAgentRepository();
    workspaceAccess = new InMemoryWorkspaceAccess();
    chainSync = new RecordingChainSyncAdapter();
    workspaceAccess.seed({ workspaceId, userSubject, role: 'OWNER' });
    service = new AgentsService(agents, workspaceAccess, chainSync);
  });

  it('creates and lists agents inside the caller workspace', async () => {
    const created = await service.create({
      workspaceId,
      userSubject,
      name: 'ResearchBot',
      walletLabel: 'test-wallet',
      network: 'base-sepolia',
    });

    expect(created.status).toBe(AgentStatuses.ACTIVE);
    const listed = await service.list(workspaceId, userSubject);
    expect(listed).toHaveLength(1);
    expect(listed[0]?.id).toBe(created.id);
    expect(chainSync.registerCalls).toEqual([
      { workspaceId, agentId: created.id },
    ]);
  });

  it('denies cross-workspace access even when the agent id is known', async () => {
    const created = await service.create({
      workspaceId,
      userSubject,
      name: 'ResearchBot',
    });
    workspaceAccess.seed({
      workspaceId: otherWorkspaceId,
      userSubject,
      role: 'OWNER',
    });

    await expect(
      service.get({
        workspaceId: otherWorkspaceId,
        userSubject,
        agentId: created.id,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.AGENT_NOT_FOUND,
    } satisfies Partial<AppError>);
  });

  it('pauses, resumes and revokes agents through valid transitions only', async () => {
    const created = await service.create({
      workspaceId,
      userSubject,
      name: 'ResearchBot',
    });
    chainSync.clear();

    const paused = await service.pause({
      workspaceId,
      userSubject,
      agentId: created.id,
    });
    expect(paused.status).toBe(AgentStatuses.PAUSED);
    expect(chainSync.statusCalls).toEqual([
      { workspaceId, agentId: created.id, status: 'PAUSED' },
    ]);

    const resumed = await service.resume({
      workspaceId,
      userSubject,
      agentId: created.id,
    });
    expect(resumed.status).toBe(AgentStatuses.ACTIVE);
    expect(chainSync.statusCalls).toEqual([
      { workspaceId, agentId: created.id, status: 'PAUSED' },
      { workspaceId, agentId: created.id, status: 'ACTIVE' },
    ]);

    const revoked = await service.revoke({
      workspaceId,
      userSubject,
      agentId: created.id,
    });
    expect(revoked.status).toBe(AgentStatuses.REVOKED);
    expect(chainSync.statusCalls).toEqual([
      { workspaceId, agentId: created.id, status: 'PAUSED' },
      { workspaceId, agentId: created.id, status: 'ACTIVE' },
      { workspaceId, agentId: created.id, status: 'REVOKED' },
    ]);

    await expect(
      service.pause({
        workspaceId,
        userSubject,
        agentId: created.id,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.AGENT_INVALID_TRANSITION,
    } satisfies Partial<AppError>);
  });

  it('rejects callers without workspace membership', async () => {
    await expect(
      service.create({
        workspaceId,
        userSubject: 'outsider',
        name: 'Nope',
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.WORKSPACE_ACCESS_DENIED,
    } satisfies Partial<AppError>);
  });

  it('denies ADMIN agent lifecycle and write', async () => {
    workspaceAccess.seed({
      workspaceId,
      userSubject: 'admin-1',
      role: 'ADMIN',
    });
    const created = await service.create({
      workspaceId,
      userSubject,
      name: 'ResearchBot',
    });

    await expect(
      service.create({
        workspaceId,
        userSubject: 'admin-1',
        name: 'Nope',
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.WORKSPACE_ROLE_DENIED,
    } satisfies Partial<AppError>);

    await expect(
      service.pause({
        workspaceId,
        userSubject: 'admin-1',
        agentId: created.id,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.WORKSPACE_ROLE_DENIED,
    } satisfies Partial<AppError>);
  });
});
