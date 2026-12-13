import { HttpException, Inject, Injectable } from '@nestjs/common';
import {
  WORKSPACE_ACCESS,
  type WorkspaceAccess,
} from '../../identity/ports/workspace-access.port';
import { WorkspacePermissions } from '../../identity/workspace-permissions';
import {
  ReadinessService,
  type ReadinessCheck,
} from '../../health/readiness.service';
import {
  assessOpsStatus,
  type OpsIssue,
  type OpsOverall,
} from '../domain/assess-ops-status';
import {
  OPS_ACTIVITY_READER,
  type OpsActivityReader,
  type OpsChainSyncSummary,
  type OpsPaymentSummary,
  type OpsWebhookSummary,
} from '../ports/ops-activity.reader';
import {
  OPS_CHAIN_PROBE,
  type OpsChainProbe,
  type OpsChainSnapshot,
} from '../ports/ops-chain-probe.port';

export const PAYMENT_WINDOW_MS = 24 * 60 * 60 * 1000;

export type OpsStatus = {
  overall: OpsOverall;
  checkedAt: Date;
  issues: OpsIssue[];
  dependencies: ReadinessCheck[];
  chain: OpsChainSnapshot;
  chainSync: OpsChainSyncSummary;
  payments: OpsPaymentSummary & { windowHours: number };
  webhooks: OpsWebhookSummary;
};

/** "Is settlement healthy right now, and if not, what do I fix?" for one workspace. */
@Injectable()
export class OpsStatusService {
  constructor(
    @Inject(WORKSPACE_ACCESS) private readonly access: WorkspaceAccess,
    private readonly readiness: ReadinessService,
    @Inject(OPS_CHAIN_PROBE) private readonly chain: OpsChainProbe,
    @Inject(OPS_ACTIVITY_READER) private readonly activity: OpsActivityReader,
  ) {}

  async status(input: {
    workspaceId: string;
    userSubject: string;
    now?: Date;
  }): Promise<OpsStatus> {
    // Wallet addresses and balances are operator data: OWNER and ADMIN only.
    await this.access.assertCan(
      input.userSubject,
      input.workspaceId,
      WorkspacePermissions.CHAIN_SYNC_MANAGE,
    );
    const now = input.now ?? new Date();
    const since = new Date(now.getTime() - PAYMENT_WINDOW_MS);
    const [dependencies, chain, chainSync, payments, webhooks] =
      await Promise.all([
        this.dependencies(),
        this.chain.snapshot(),
        this.activity.chainSync(input.workspaceId, now),
        this.activity.payments(input.workspaceId, since, now),
        this.activity.webhooks(input.workspaceId, since),
      ]);
    const { overall, issues } = assessOpsStatus({
      readiness: dependencies,
      chain,
      chainSync,
      payments,
      webhooks,
    });
    return {
      overall,
      checkedAt: now,
      issues,
      dependencies,
      chain,
      chainSync,
      payments: { ...payments, windowHours: PAYMENT_WINDOW_MS / 3_600_000 },
      webhooks,
    };
  }

  /** Readiness throws 503 when a required dependency is down; the status page reports it instead. */
  private async dependencies(): Promise<ReadinessCheck[]> {
    try {
      return (await this.readiness.check()).checks;
    } catch (err) {
      if (err instanceof HttpException) {
        const body = err.getResponse() as { checks?: ReadinessCheck[] };
        if (Array.isArray(body?.checks)) return body.checks;
      }
      return [
        {
          name: 'readiness',
          kind: 'required',
          status: 'down',
          detail: 'readiness checks could not run',
        },
      ];
    }
  }
}
