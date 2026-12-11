import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import { AgentsService } from '../../agents/agents.service';
import { PoliciesService } from '../../policies/policies.service';
import {
  assessAgentVault,
  type VaultAssessment,
  type VaultPolicyLimits,
} from '../domain/assess-agent-vault';
import {
  AGENT_VAULT_READER,
  type AgentVaultReader,
  type AgentVaultSnapshot,
} from '../ports/agent-vault.reader';

export type AgentVaultView = {
  agentId: string;
  checkedAt: Date;
  chain:
    | Extract<AgentVaultSnapshot, { configured: false }>
    | Extract<AgentVaultSnapshot, { reachable: false }>
    | null;
  vault: {
    chainId: number;
    vaultAddress: string;
    vaultPaused: boolean;
    agentStatus: string;
    revokedLocally: boolean;
  } | null;
  policy: (VaultPolicyLimits & { version: number }) | null;
  /** Per-agent top-up ceiling when automatic funding is on; null when off. */
  autoFundCapBaseUnits: string | null;
  assessment: VaultAssessment | null;
};

/** "Can this agent actually pay right now?": its on-chain vault next to its budget. */
@Injectable()
export class AgentVaultService {
  constructor(
    private readonly agents: AgentsService,
    private readonly policies: PoliciesService,
    @Inject(AGENT_VAULT_READER) private readonly reader: AgentVaultReader,
    private readonly config: ConfigService,
  ) {}

  async view(input: {
    workspaceId: string;
    userSubject: string;
    agentId: string;
    now?: Date;
  }): Promise<AgentVaultView> {
    // agents:read, and the agent must belong to this workspace (404 otherwise).
    await this.agents.get(input);
    const policy = await this.activePolicy(input);
    const now = input.now ?? new Date();
    const snapshot = await this.reader.read(
      input.agentId,
      policy && policy.allowedAssets.length > 0 ? policy.allowedAssets : null,
    );
    const limits = policy
      ? {
          version: policy.version,
          dailyBudgetBaseUnits: policy.dailyBudgetBaseUnits,
          perTransactionMaxBaseUnits: policy.perTransactionMaxBaseUnits,
        }
      : null;

    if (!snapshot.configured || !snapshot.reachable) {
      return {
        agentId: input.agentId,
        checkedAt: now,
        chain: snapshot,
        vault: null,
        policy: limits,
        autoFundCapBaseUnits: this.autoFundCap(),
        assessment: null,
      };
    }
    return {
      agentId: input.agentId,
      checkedAt: now,
      chain: null,
      vault: {
        chainId: snapshot.chainId,
        vaultAddress: snapshot.vaultAddress,
        vaultPaused: snapshot.vaultPaused,
        agentStatus: snapshot.agentStatus,
        revokedLocally: snapshot.revokedLocally,
      },
      policy: limits,
      autoFundCapBaseUnits: this.autoFundCap(),
      assessment: assessAgentVault({
        agentStatus: snapshot.agentStatus,
        revokedLocally: snapshot.revokedLocally,
        vaultPaused: snapshot.vaultPaused,
        assets: snapshot.assets,
        policy: limits,
        now,
      }),
    };
  }

  private async activePolicy(input: {
    workspaceId: string;
    userSubject: string;
    agentId: string;
  }) {
    try {
      const policy = await this.policies.requireActiveForAgent(
        input.workspaceId,
        input.userSubject,
        input.agentId,
      );
      return { version: policy.version, ...policy.rules };
    } catch (err) {
      if (err instanceof AppError && err.code === ErrorCodes.POLICY_NOT_FOUND) {
        return null;
      }
      throw err;
    }
  }

  private autoFundCap(): string | null {
    const mode = (this.config.get<string>('PAYMENT_MANAGER_MODE') ?? '')
      .trim()
      .toLowerCase();
    const on =
      mode === 'rpc-v2' &&
      Boolean(this.config.get<string>('FUND_MANAGER_PRIVATE_KEY')?.trim());
    return on
      ? this.config.get<string>('AEGORA_V2_AUTO_FUND_MAX_BASE_UNITS')?.trim() ||
          null
      : null;
  }
}
