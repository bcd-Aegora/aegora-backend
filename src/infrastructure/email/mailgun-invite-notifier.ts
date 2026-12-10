import { Logger } from '@nestjs/common';
import type {
  InviteEmail,
  InviteEmailOutcome,
  InviteNotifier,
} from '../../modules/memberships/ports/invite-notifier.port';
import { AEGORA_LOGO_PNG_BASE64 } from './aegora-logo-email';
import {
  INVITE_LOGO_FILENAME,
  INVITE_SUBJECT,
  buildInviteHtml,
  buildInviteText,
} from './invite-email-content';

// Decoded once at load; the logo is attached inline so it shows without
// remote-image loading (often blocked) or a publicly reachable console URL.
const LOGO_PNG = Buffer.from(AEGORA_LOGO_PNG_BASE64, 'base64');

export type MailgunRegion = 'us' | 'eu';

// Fixed hosts only: the API key must never be sent to a configurable URL.
export const MAILGUN_API_BASE_URLS: Record<MailgunRegion, string> = {
  us: 'https://api.mailgun.net',
  eu: 'https://api.eu.mailgun.net',
};

export type MailgunInviteNotifierOptions = {
  region: MailgunRegion;
  /** Sending domain verified in Mailgun, for example `mg.example.com`. */
  domain: string;
  apiKey: string;
  from: string;
  signInUrl: string;
  timeoutMs?: number;
  /** Injectable for tests; defaults to the global fetch. */
  fetchFn?: typeof fetch;
};

const DEFAULT_TIMEOUT_MS = 5000;

export class MailgunInviteNotifier implements InviteNotifier {
  private readonly logger = new Logger(MailgunInviteNotifier.name);
  private readonly endpoint: string;
  private readonly authorization: string;
  private readonly fetchFn: typeof fetch;

  constructor(private readonly options: MailgunInviteNotifierOptions) {
    this.endpoint = `${MAILGUN_API_BASE_URLS[options.region]}/v3/${encodeURIComponent(
      options.domain,
    )}/messages`;
    // Mailgun uses HTTP Basic auth with the literal user "api".
    this.authorization = `Basic ${Buffer.from(`api:${options.apiKey}`).toString('base64')}`;
    this.fetchFn = options.fetchFn ?? fetch;
  }

  async send(invite: InviteEmail): Promise<InviteEmailOutcome> {
    // multipart/form-data: required by Mailgun for inline attachments.
    const body = new FormData();
    body.append('from', this.options.from);
    body.append('to', invite.to);
    body.append('subject', INVITE_SUBJECT);
    body.append('text', buildInviteText(invite, this.options.signInUrl));
    body.append('html', buildInviteHtml(invite, this.options.signInUrl));
    body.append(
      'inline',
      new Blob([LOGO_PNG], { type: 'image/png' }),
      INVITE_LOGO_FILENAME,
    );

    try {
      const response = await this.fetchFn(this.endpoint, {
        method: 'POST',
        headers: { Authorization: this.authorization },
        body,
        signal: AbortSignal.timeout(
          this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        ),
      });
      if (response.ok) return 'sent';
      // Status only: the response body can echo the recipient or the sender.
      this.logger.warn(`Invite email rejected (HTTP ${response.status})`);
      return 'failed';
    } catch (error) {
      // Log the error class only, never the message or the request.
      this.logger.warn(
        `Invite email failed (${error instanceof Error ? error.name : 'UnknownError'})`,
      );
      return 'failed';
    }
  }
}
