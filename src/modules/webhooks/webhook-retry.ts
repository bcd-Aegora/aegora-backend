import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { Queue } from 'bullmq';
import { WEBHOOK_QUEUE } from './webhook-retry.constants';
import { WebhooksService } from './webhooks.service';

const SWEEP_EVERY_MS = 30_000;

/** Redis keeps one schedule however many API instances run. */
@Injectable()
export class WebhookRetryScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(WebhookRetryScheduler.name);

  constructor(@InjectQueue(WEBHOOK_QUEUE) private readonly queue: Queue) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.queue.upsertJobScheduler(
        'webhook-retry-sweep',
        { every: SWEEP_EVERY_MS },
        {
          name: 'retry-due',
          data: {},
          opts: { removeOnComplete: 10, removeOnFail: 50 },
        },
      );
    } catch (error) {
      // First attempts still go out; only retries wait for the next restart.
      this.logger.error(
        `Webhook retry schedule not registered: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}

@Processor(WEBHOOK_QUEUE)
export class WebhookRetryProcessor extends WorkerHost {
  constructor(private readonly webhooks: WebhooksService) {
    super();
  }

  async process(): Promise<void> {
    await this.webhooks.retryDue(new Date());
  }
}
