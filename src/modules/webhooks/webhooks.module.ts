import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { WEBHOOK_DISPATCHER } from './ports/webhook-dispatcher.port';
import { WEBHOOK_QUEUE } from './webhook-retry.constants';
import { WebhookRetryProcessor, WebhookRetryScheduler } from './webhook-retry';
import { WebhooksController } from './webhooks.controller';
import { WebhooksService } from './webhooks.service';
import {
  parseWebhookSecretKey,
  WEBHOOK_SECRET_KEY,
} from './webhook-secret-cipher';
import { WEBHOOK_URL_POLICY } from './webhook-url-policy';

@Global()
@Module({
  imports: [
    DatabaseModule,
    WorkspaceAccessModule,
    BullModule.registerQueue({ name: WEBHOOK_QUEUE }),
  ],
  controllers: [WebhooksController],
  providers: [
    WebhooksService,
    WebhookRetryScheduler,
    WebhookRetryProcessor,
    { provide: WEBHOOK_DISPATCHER, useExisting: WebhooksService },
    {
      provide: WEBHOOK_SECRET_KEY,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        parseWebhookSecretKey(
          config.get<string>('WEBHOOK_SECRET_ENCRYPTION_KEY'),
        ),
    },
    {
      provide: WEBHOOK_URL_POLICY,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        production: config.get<string>('NODE_ENV') === 'production',
      }),
    },
  ],
  exports: [WebhooksService, WEBHOOK_DISPATCHER],
})
export class WebhooksModule {}
