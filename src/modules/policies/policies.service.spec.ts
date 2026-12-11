import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { AgentsService } from '../agents/agents.service';
import { InMemoryAgentRepository } from '../agents/infrastructure/in-memory-agent.repository';
import { RecordingChainSyncAdapter } from '../chain-sync/infrastructure/recording-chain-sync.adapter';
import { PolicyReconciliationService } from '../chain-sync/application/policy-reconciliation.service';
import { InMemoryWorkspaceAccess } from '../identity/in-memory-workspace-access';
import { canonicalPolicyHash } from './domain/canonical-policy-hash';
import { PolicyStatuses } from './domain/policy';
import type { PolicyRules } from './domain/policy-rules';
import { InMemoryPolicyRepository } from './infrastructure/in-memory-policy.repository';
import { PoliciesService } from './policies.service';

const rules = (overrides: Partial<PolicyRules> = {}): PolicyRules => ({
  dailyBudgetBaseUnits: '1000000',
  monthlyBudgetBaseUnits: null,
  perTransactionMaxBaseUnits: '250000',
  approvalThresholdBaseUnits: '100000',
  allowedAssets: ['USDC'],
  allowedNetworks: ['eip155:84532'],
  providerAllowlist: [],
  providerDenylist: [],
  allowedCategories: ['data'],
  velocityLimitPerHour: 20,
  activeFrom: null,
  expiresAt: null,
  ...overrides,
});

describe('PoliciesService', () => {
  const workspaceId = 'ws_1';
  const userSubject = 'user-1';

  let agents: InMemoryAgentRepository;
  let policies: InMemoryPolicyRepository;
  let workspaceAccess: InMemoryWorkspaceAccess;
  let chainSync: RecordingChainSyncAdapter;
  let policyReconciliation: {
    preview: jest.Mock;
    reconcile: jest.Mock;
  };
  let service: PoliciesService;
  let agentId: string;

  beforeEach(async () => {
    agents = new InMemoryAgentRepository();
    policies = new InMemoryPolicyRepository();
    workspaceAccess = new InMemoryWorkspaceAccess();
    chainSync = new RecordingChainSyncAdapter();
    workspaceAccess.seed({ workspaceId, userSubject, role: 'OWNER' });
    const agentsService = new AgentsService(agents, workspaceAccess, chainSync);
    policyReconciliation = {
      preview: jest.fn(),
      reconcile: jest.fn(),
    };
    service = new PoliciesService(
      policies,
      agentsService,
      workspaceAccess,
      chainSync,
      policyReconciliation as unknown as PolicyReconciliationService,
    );

    const agent = await agentsService.create({
      workspaceId,
      userSubject,
      name: 'ResearchBot',
    });
    agentId = agent.id;
  });

  it('creates v1 then v2 with active pointer and stable hash', async () => {
    const v1 = await service.createVersion({
      workspaceId,
      userSubject,
      agentId,
      rules: rules(),
    });

    expect(v1.version).toBe(1);
    expect(v1.status).toBe(PolicyStatuses.ACTIVE);
    expect(v1.policyHash).toBe(canonicalPolicyHash(rules()));

    const v2 = await service.createVersion({
      workspaceId,
      userSubject,
      agentId,
      rules: rules({ perTransactionMaxBaseUnits: '300000' }),
    });

    expect(v2.version).toBe(2);
    expect(v2.status).toBe(PolicyStatuses.ACTIVE);
    expect(v2.supersedesPolicyId).toBe(v1.id);
    expect(chainSync.publishPolicyCalls).toEqual([
      { workspaceId, agentId, policyId: v1.id },
      { workspaceId, agentId, policyId: v2.id },
    ]);

    const history = await service.listForAgent(
      workspaceId,
      userSubject,
      agentId,
    );
    expect(history.map((row) => [row.version, row.status])).toEqual([
      [2, PolicyStatuses.ACTIVE],
      [1, PolicyStatuses.SUPERSEDED],
    ]);
  });

  it('rejects policy creation for revoked agents', async () => {
    const agentsService = new AgentsService(
      agents,
      workspaceAccess,
      new RecordingChainSyncAdapter(),
    );
    await agentsService.revoke({ workspaceId, userSubject, agentId });

    await expect(
      service.createVersion({
        workspaceId,
        userSubject,
        agentId,
        rules: rules(),
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.POLICY_AGENT_REVOKED,
    } satisfies Partial<AppError>);
  });

  it('hides policies outside the caller workspace', async () => {
    const created = await service.createVersion({
      workspaceId,
      userSubject,
      agentId,
      rules: rules(),
    });

    await expect(
      service.getById('ws_other', userSubject, created.id),
    ).rejects.toMatchObject({
      code: ErrorCodes.WORKSPACE_ACCESS_DENIED,
    } satisfies Partial<AppError>);
  });

  it('denies DEVELOPER policy write and allows REVIEWER policy read', async () => {
    await service.createVersion({
      workspaceId,
      userSubject,
      agentId,
      rules: rules(),
    });

    workspaceAccess.seed({
      workspaceId,
      userSubject: 'dev-1',
      role: 'DEVELOPER',
    });
    workspaceAccess.seed({
      workspaceId,
      userSubject: 'reviewer-1',
      role: 'REVIEWER',
    });

    await expect(
      service.createVersion({
        workspaceId,
        userSubject: 'dev-1',
        agentId,
        rules: rules({ perTransactionMaxBaseUnits: '1000' }),
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.WORKSPACE_ROLE_DENIED,
    } satisfies Partial<AppError>);

    const listed = await service.listForAgent(
      workspaceId,
      'reviewer-1',
      agentId,
    );
    expect(listed.length).toBeGreaterThan(0);
  });

  it('rejects reconciliation for a user without policy-write permission', async () => {
    workspaceAccess.seed({
      workspaceId,
      userSubject: 'dev-1',
      role: 'DEVELOPER',
    });

    await expect(
      service.getReconciliationPreview({
        workspaceId,
        userSubject: 'dev-1',
        agentId,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.WORKSPACE_ROLE_DENIED,
    } satisfies Partial<AppError>);
    await expect(
      service.reconcileActivePolicy({
        workspaceId,
        userSubject: 'dev-1',
        agentId,
        confirmation: {
          policyId: 'policy-1',
          policyVersion: 1,
          policyHash: 'a'.repeat(64),
        },
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.WORKSPACE_ROLE_DENIED,
    } satisfies Partial<AppError>);
    expect(policyReconciliation.preview).not.toHaveBeenCalled();
    expect(policyReconciliation.reconcile).not.toHaveBeenCalled();
  });

  it('still loads historical superseded versions by id', async () => {
    const v1 = await service.createVersion({
      workspaceId,
      userSubject,
      agentId,
      rules: rules(),
    });
    await service.createVersion({
      workspaceId,
      userSubject,
      agentId,
      rules: rules({ dailyBudgetBaseUnits: '2000000' }),
    });

    const historical = await service.getById(workspaceId, userSubject, v1.id);
    expect(historical.status).toBe(PolicyStatuses.SUPERSEDED);
    expect(historical.version).toBe(1);
  });
});
