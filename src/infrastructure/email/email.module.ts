import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { INVITE_NOTIFIER } from '../../modules/memberships/ports/invite-notifier.port';
import { DisabledInviteNotifier } from './disabled-invite-notifier';
import {
  MailgunInviteNotifier,
  type MailgunRegion,
} from './mailgun-invite-notifier';
import { SesInviteNotifier, createSesClient } from './ses-invite-notifier';

@Module({
  imports: [ConfigModule],
  providers: [
    DisabledInviteNotifier,
    {
      provide: INVITE_NOTIFIER,
      inject: [ConfigService, DisabledInviteNotifier],
      useFactory: (config: ConfigService, disabled: DisabledInviteNotifier) => {
        const mode = config.get<string>('INVITE_EMAIL_ADAPTER') ?? 'disabled';
        if (mode === 'mailgun') {
          // validateEnv guarantees these are present when the adapter is `mailgun`.
          const base = config
            .getOrThrow<string>('CONSOLE_BASE_URL')
            .replace(/\/+$/, '');
          return new MailgunInviteNotifier({
            region: (config.get<string>('MAILGUN_REGION') ??
              'us') as MailgunRegion,
            domain: config.getOrThrow<string>('MAILGUN_DOMAIN'),
            apiKey: config.getOrThrow<string>('MAILGUN_API_KEY'),
            from: config.getOrThrow<string>('INVITE_EMAIL_FROM'),
            signInUrl: `${base}/login`,
          });
        }
        if (mode !== 'ses') return disabled;
        // validateEnv guarantees these are present when the adapter is `ses`.
        const region = config.getOrThrow<string>('AWS_REGION');
        const base = config
          .getOrThrow<string>('CONSOLE_BASE_URL')
          .replace(/\/+$/, '');
        return new SesInviteNotifier({
          from: config.getOrThrow<string>('INVITE_EMAIL_FROM'),
          signInUrl: `${base}/login`,
          client: createSesClient(region),
        });
      },
    },
  ],
  exports: [INVITE_NOTIFIER],
})
export class EmailModule {}
