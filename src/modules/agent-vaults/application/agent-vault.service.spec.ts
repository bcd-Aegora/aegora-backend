import { ConfigService } from '@nestjs/config';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import type { AgentsService } from '../../agents/agents.service';
import type { PoliciesService } from '../../policies/policies.service';
import type {
  AgentVaultReader,
  AgentVaultSnapshot,
} from '../ports/agent-vault.reader';
import { AgentVaultService } from './agent-vault.service';

const NOW = new Date('2026-12-11T10:00:00.000Z');

describe('AgentVaultService', () => {
  let agentDenied: AppError | null;
  let hasPolicy: boolean;
  let snapshot: AgentVaultSnapshot;
  let requestedAssets: string[] | null | undefined;

  const make = (env: Record<string, string> = {}) =>
    new AgentVaultService(
      {
        get: async () => {
          if (agentDenied) throw agentDenied;
          return {};
        },
      } as unknown as AgentsService,
      {
        requireActiveForAgent: async () => {
          if (!hasPolicy) {
            throw new AppError(ErrorCodes.POLICY_NOT_FOUND, 'none', 404);
          }
          return {
            version: 3,
            rules: {
              dailyBudgetBaseUnits: '10000000',
              perTransactionMaxBaseUnits: '2000000',
              allowedAssets: ['USDC'],
            },
          };
        },
      } as unknown as PoliciesService,
      {
        read: async (_agent, assets) => {
          requestedAssets = assets;
          return snapshot;
        },
      } as AgentVaultReader,
      new ConfigService(env),
    );

  beforeEach(() => {
    agentDenied = null;
    hasPolicy = true;
    requestedAssets = undefined;
    snapshot = {
      configured: true,
      reachable: true,
      chainId: 84532,
      vaultAddress: '0xvault',
      vaultPaused: false,
      agentStatus: 'ACTIVE',
      revokedLocally: false,
      assets: [
        {
          symbol: 'USDC',
          address: '0xusdc',
          balanceBaseUnits: '0',
          dailyLimitBaseUnits: '10000000',
          spentTodayBaseUnits: '0',
        },
      ],
    };
  });

  const input = {
    workspaceId: 'ws_1',
    userSubject: 'u',
    agentId: 'agt_1',
    now: NOW,
  };

  it('assesses the vault against the active budget, reading only its assets', async () => {
    const view = await make().view(input);
    expect(requestedAssets).toEqual(['USDC']);
    expect(view.policy).toEqual({
      version: 3,
      dailyBudgetBaseUnits: '10000000',
      perTransactionMaxBaseUnits: '2000000',
    });
    expect(view.assessment?.issues.map((i) => i.code)).toEqual(['VAULT_EMPTY']);
    expect(view.chain).toBeNull();
  });

  it('still answers without an active budget', async () => {
    hasPolicy = false;
    const view = await make().view(input);
    expect(requestedAssets).toBeNull();
    expect(view.policy).toBeNull();
    expect(view.assessment?.issues.map((i) => i.code)).toContain(
      'NO_ACTIVE_POLICY',
    );
  });

  it('refuses when the caller cannot read the agent (other workspace, no role)', async () => {
    agentDenied = new AppError(
      ErrorCodes.AGENT_NOT_FOUND,
      'Agent not found',
      404,
    );
    await expect(make().view(input)).rejects.toBe(agentDenied);
  });

  it('passes through an unreachable chain without an assessment', async () => {
    snapshot = { configured: true, reachable: false, error: 'timeout' };
    const view = await make().view(input);
    expect(view.chain).toEqual(snapshot);
    expect(view.assessment).toBeNull();
  });

  it('reports the funding cap only when automatic funding is on', async () => {
    expect((await make().view(input)).autoFundCapBaseUnits).toBeNull();
    const on = make({
      PAYMENT_MANAGER_MODE: 'rpc-v2',
      FUND_MANAGER_PRIVATE_KEY: 'set',
      AEGORA_V2_AUTO_FUND_MAX_BASE_UNITS: '10000000',
    });
    expect((await on.view(input)).autoFundCapBaseUnits).toBe('10000000');
  });
});
