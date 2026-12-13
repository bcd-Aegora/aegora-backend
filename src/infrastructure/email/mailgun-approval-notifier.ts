import { Logger } from '@nestjs/common';
import type {
  ApprovalEmail,
  ApprovalEmailNotifier,
} from '../../modules/approvals/ports/approval-email.port';
import { APPROVAL_SUBJECT, buildApprovalText } from './approval-email-content';
import {
  MAILGUN_API_BASE_URLS,
  type MailgunRegion,
} from './mailgun-invite-notifier';

export type MailgunApprovalNotifierOptions = {
  region: MailgunRegion;
  domain: string;
  apiKey: string;
  from: string;
  approvalsUrl: string;
  timeoutMs?: number;
  /** Injectable for tests; defaults to the global fetch. */
  fetchFn?: typeof fetch;
};

export class MailgunApprovalNotifier implements ApprovalEmailNotifier {
  readonly enabled = true;
  private readonly logger = new Logger(MailgunApprovalNotifier.name);

  constructor(private readonly options: MailgunApprovalNotifierOptions) {}

  async send(email: ApprovalEmail): Promise<'sent' | 'failed'> {
    const { region, domain, apiKey, from, approvalsUrl } = this.options;
    const body = new FormData();
    body.append('from', from);
    body.append('to', email.to);
    body.append('subject', APPROVAL_SUBJECT);
    body.append('text', buildApprovalText(email, approvalsUrl));

    try {
      const response = await (this.options.fetchFn ?? fetch)(
        `${MAILGUN_API_BASE_URLS[region]}/v3/${encodeURIComponent(domain)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${Buffer.from(`api:${apiKey}`).toString('base64')}`,
          },
          body,
          signal: AbortSignal.timeout(this.options.timeoutMs ?? 5000),
        },
      );
      if (response.ok) return 'sent';
      // Status only: the response body can echo the recipient or the sender.
      this.logger.warn(`Approval email rejected (HTTP ${response.status})`);
      return 'failed';
    } catch (error) {
      this.logger.warn(
        `Approval email failed (${error instanceof Error ? error.name : 'UnknownError'})`,
      );
      return 'failed';
    }
  }
}
