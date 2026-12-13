import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { Queue } from 'bullmq';
import { PaymentsService } from './payments.service';

export const PAYMENT_RECONCILE_QUEUE = 'payment-reconcile';

const SWEEP_EVERY_MS = 60_000;

/** Redis keeps one schedule however many API instances run. */
@Injectable()
export class PaymentReconcileScheduler implements OnApplicationBootstrap {
  private readonly logger = new Logger(PaymentReconcileScheduler.name);

  constructor(
    @InjectQueue(PAYMENT_RECONCILE_QUEUE) private readonly queue: Queue,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await this.queue.upsertJobScheduler(
        'payment-reconcile-sweep',
        { every: SWEEP_EVERY_MS },
        {
          name: 'reconcile-stuck',
          data: {},
          opts: { removeOnComplete: 10, removeOnFail: 50 },
        },
      );
    } catch (error) {
      // The manual reconcile endpoint still works without it.
      this.logger.error(
        `Payment reconcile schedule not registered: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}

@Processor(PAYMENT_RECONCILE_QUEUE)
export class PaymentReconcileProcessor extends WorkerHost {
  constructor(private readonly payments: PaymentsService) {
    super();
  }

  async process(): Promise<void> {
    await this.payments.reconcileStuck(new Date());
  }
}
