import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import {
  APPROVAL_EMAIL_NOTIFIER,
  type ApprovalEmailNotifier,
} from '../../modules/approvals/ports/approval-email.port';
import { approvalsUrl } from './approval-email-content';
import { MailgunApprovalNotifier } from './mailgun-approval-notifier';
import type { MailgunRegion } from './mailgun-invite-notifier';

const disabled: ApprovalEmailNotifier = {
  enabled: false,
  send: () => Promise.resolve('failed'),
};

@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: APPROVAL_EMAIL_NOTIFIER,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        if (config.get<string>('APPROVAL_EMAIL_ADAPTER') !== 'mailgun') {
          return disabled;
        }
        // validateEnv guarantees these are present when the adapter is `mailgun`.
        return new MailgunApprovalNotifier({
          region: (config.get<string>('MAILGUN_REGION') ??
            'us') as MailgunRegion,
          domain: config.getOrThrow<string>('MAILGUN_DOMAIN'),
          apiKey: config.getOrThrow<string>('MAILGUN_API_KEY'),
          from: config.getOrThrow<string>('INVITE_EMAIL_FROM'),
          approvalsUrl: approvalsUrl(
            config.getOrThrow<string>('CONSOLE_BASE_URL'),
          ),
        });
      },
    },
  ],
  exports: [APPROVAL_EMAIL_NOTIFIER],
})
export class ApprovalEmailModule {}
