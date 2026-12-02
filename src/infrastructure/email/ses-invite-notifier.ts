import { Logger } from '@nestjs/common';
import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import type {
  InviteEmail,
  InviteEmailOutcome,
  InviteNotifier,
} from '../../modules/memberships/ports/invite-notifier.port';
import { INVITE_SUBJECT, buildInviteText } from './invite-email-content';

export type SesSender = {
  send(
    command: SendEmailCommand,
    options?: { abortSignal?: AbortSignal },
  ): Promise<unknown>;
};

export type SesInviteNotifierOptions = {
  from: string;
  signInUrl: string;
  client: SesSender;
  timeoutMs?: number;
};

const DEFAULT_TIMEOUT_MS = 5000;

export function createSesClient(region: string): SESv2Client {
  // Credentials come from the default AWS provider chain (task/instance role,
  // SSO profile, ...). No access keys are read from application config.
  return new SESv2Client({ region });
}

export class SesInviteNotifier implements InviteNotifier {
  private readonly logger = new Logger(SesInviteNotifier.name);

  constructor(private readonly options: SesInviteNotifierOptions) {}

  async send(invite: InviteEmail): Promise<InviteEmailOutcome> {
    const command = new SendEmailCommand({
      FromEmailAddress: this.options.from,
      Destination: { ToAddresses: [invite.to] },
      Content: {
        Simple: {
          Subject: { Data: INVITE_SUBJECT, Charset: 'UTF-8' },
          Body: {
            Text: {
              Data: buildInviteText(invite, this.options.signInUrl),
              Charset: 'UTF-8',
            },
          },
        },
      },
    });

    try {
      await this.options.client.send(command, {
        abortSignal: AbortSignal.timeout(
          this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        ),
      });
      return 'sent';
    } catch (error) {
      // Log the error class only: provider messages can echo the recipient.
      this.logger.warn(
        `Invite email failed (${error instanceof Error ? error.name : 'UnknownError'})`,
      );
      return 'failed';
    }
  }
}
