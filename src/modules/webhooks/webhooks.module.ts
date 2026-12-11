import { Global, Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { WEBHOOK_DISPATCHER } from './ports/webhook-dispatcher.port';
import { WebhooksController } from './webhooks.controller';
import { WebhooksService } from './webhooks.service';

@Global()
@Module({
  imports: [DatabaseModule, WorkspaceAccessModule],
  controllers: [WebhooksController],
  providers: [
    WebhooksService,
    { provide: WEBHOOK_DISPATCHER, useExisting: WebhooksService },
  ],
  exports: [WebhooksService, WEBHOOK_DISPATCHER],
})
export class WebhooksModule {}
