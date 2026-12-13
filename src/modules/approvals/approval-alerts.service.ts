import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  WEBHOOK_DISPATCHER,
  type WebhookDispatcher,
} from '../webhooks/ports/webhook-dispatcher.port';
import type {
  ApprovalAlerts,
  ApprovalRequested,
} from './ports/approval-alerts.port';
import {
  APPROVAL_EMAIL_NOTIFIER,
  type ApprovalEmailNotifier,
} from './ports/approval-email.port';
import {
  APPROVER_DIRECTORY,
  type ApproverDirectory,
} from './ports/approver-directory.port';

/** An agent can raise many reviews quickly; approvers' inboxes are bounded. */
const MAX_EMAIL_ALERTS_PER_WINDOW = 20;
const EMAIL_WINDOW_MS = 60 * 60 * 1000;
const MAX_RECIPIENTS = 10;

@Injectable()
export class ApprovalAlertsService implements ApprovalAlerts {
  private readonly logger = new Logger(ApprovalAlertsService.name);
  /** Per process, like the HTTP rate limit. */
  private readonly emailedAt = new Map<string, number[]>();

  constructor(
    @Inject(APPROVER_DIRECTORY)
    private readonly approvers: ApproverDirectory,
    @Inject(APPROVAL_EMAIL_NOTIFIER)
    private readonly email: ApprovalEmailNotifier,
    @Inject(WEBHOOK_DISPATCHER)
    private readonly webhooks: WebhookDispatcher,
  ) {}

  async requested(input: ApprovalRequested): Promise<void> {
    const outcomes = await Promise.allSettled([
      this.webhooks.dispatchEvent(input.workspaceId, 'approval.requested', {
        approvalId: input.approvalId,
        paymentRequestId: input.paymentRequestId,
        agentName: input.agentName,
        amountBaseUnits: input.amountBaseUnits,
        asset: input.asset,
        network: input.network,
        providerId: input.providerId,
        reasonCodes: input.reasonCodes,
        expiresAt: input.expiresAt.toISOString(),
      }),
      this.emailApprovers(input),
    ]);
    for (const outcome of outcomes) {
      if (outcome.status === 'rejected') {
        this.logger.warn(
          `Approval alert failed for ${input.approvalId}: ${
            outcome.reason instanceof Error
              ? outcome.reason.name
              : 'UnknownError'
          }`,
        );
      }
    }
  }

  private async emailApprovers(input: ApprovalRequested): Promise<void> {
    if (!this.email.enabled) return;
    const emails = await this.approvers.approverEmails(input.workspaceId);
    if (emails.length === 0) {
      this.logger.warn(
        `No approver has an email address; approval ${input.approvalId} was not emailed`,
      );
      return;
    }
    if (!this.takeEmailSlot(input.workspaceId)) {
      this.logger.warn(
        `Approval email cap reached; approval ${input.approvalId} was not emailed`,
      );
      return;
    }
    await Promise.all(
      emails.slice(0, MAX_RECIPIENTS).map((to) =>
        this.email.send({
          to,
          agentName: input.agentName,
          amountBaseUnits: input.amountBaseUnits,
          asset: input.asset,
          network: input.network,
          providerId: input.providerId,
          expiresAt: input.expiresAt,
        }),
      ),
    );
  }

  private takeEmailSlot(workspaceId: string): boolean {
    const now = Date.now();
    const recent = (this.emailedAt.get(workspaceId) ?? []).filter(
      (sentAt) => now - sentAt < EMAIL_WINDOW_MS,
    );
    const allowed = recent.length < MAX_EMAIL_ALERTS_PER_WINDOW;
    if (allowed) recent.push(now);
    this.emailedAt.set(workspaceId, recent);
    return allowed;
  }
}
