import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  WORKSPACE_ACCESS,
  type WorkspaceAccess,
} from '../identity/ports/workspace-access.port';
import { WorkspacePermissions } from '../identity/workspace-permissions';
import type { WebhookEventType } from './dto/webhook.dto';
import { countWebhookAttempt } from '../../app/observability/metrics';
import { deliverSignedWebhook } from './webhook-delivery';
import {
  DELIVERY_LEASE_MS,
  DELIVERY_RETENTION_MS,
  MAX_DELIVERY_ATTEMPTS,
  RETRY_DELAYS_MS,
} from './webhook-retry.constants';
import {
  decryptSigningSecret,
  encryptSigningSecret,
  WEBHOOK_SECRET_KEY,
  WEBHOOK_SECRET_KEY_VERSION,
} from './webhook-secret-cipher';
import { signWebhookPayload } from './webhook-signature';
import {
  parseWebhookUrl,
  WEBHOOK_URL_POLICY,
  type WebhookUrlPolicy,
} from './webhook-url-policy';

export type WebhookSummary = {
  id: string;
  url: string;
  events: string[];
  secretPrefix: string;
  active: boolean;
  createdAt: Date;
};

export type CreatedWebhook = WebhookSummary & {
  signingSecret: string;
};

type StoredDelivery = {
  id: string;
  webhookId: string;
  workspaceId: string;
  event: string;
  body: string;
  status: string;
  attempts: number;
  lastStatusCode: number | null;
  lastError: string | null;
  nextAttemptAt: Date;
  createdAt: Date;
  deliveredAt: Date | null;
};

export type DeliverySummary = Omit<
  StoredDelivery,
  'body' | 'workspaceId' | 'webhookId'
>;

/** The body is left out: it carries payment details the list does not need. */
function toDeliverySummary(row: StoredDelivery): DeliverySummary {
  return {
    id: row.id,
    event: row.event,
    status: row.status,
    attempts: row.attempts,
    lastStatusCode: row.lastStatusCode,
    lastError: row.lastError,
    nextAttemptAt: row.nextAttemptAt,
    createdAt: row.createdAt,
    deliveredAt: row.deliveredAt,
  };
}

/**
 * Reads a rejection reason without `instanceof Error`, which fails for errors
 * created in another realm (for example under Jest's VM contexts).
 */
function errorMessage(error: unknown): string {
  if (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof error.message === 'string'
  ) {
    return error.message;
  }
  return 'unknown error';
}

/** The columns the signing path needs from a `workspace_webhooks` row. */
type StoredWebhook = {
  id: string;
  workspaceId: string;
  url: string;
  secretCiphertext: string | null;
  secretIv: string | null;
  secretAuthTag: string | null;
  encryptionKeyVersion: number | null;
};

@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(WORKSPACE_ACCESS) private readonly workspaceAccess: WorkspaceAccess,
    @Inject(WEBHOOK_SECRET_KEY) private readonly secretKey: Buffer | null,
    @Inject(WEBHOOK_URL_POLICY) private readonly urlPolicy: WebhookUrlPolicy,
  ) {}

  async create(input: {
    workspaceId: string;
    actorSubject: string;
    url: string;
    events: WebhookEventType[];
  }): Promise<CreatedWebhook> {
    await this.workspaceAccess.assertCan(
      input.actorSubject,
      input.workspaceId,
      WorkspacePermissions.PROVIDERS_WRITE,
    );

    // Reject internal targets up front. Delivery re-checks DNS anyway.
    parseWebhookUrl(input.url.trim(), this.urlPolicy);

    // Without the key we could only store a secret that can never be used
    // to sign, so refuse rather than create a silently broken webhook.
    if (!this.secretKey) {
      throw new AppError(
        ErrorCodes.WEBHOOK_SIGNING_UNAVAILABLE,
        'Webhook signing is not configured on this deployment',
        503,
      );
    }

    const url = input.url.trim();
    const events = [...new Set(input.events)];
    const signingSecret = `whsec_${randomBytes(24).toString('hex')}`;
    const secretPrefix = signingSecret.slice(0, 14);
    const encrypted = encryptSigningSecret(
      signingSecret,
      this.secretKey,
      input.workspaceId,
    );

    const row = await this.prisma.workspaceWebhook.create({
      data: {
        workspaceId: input.workspaceId,
        url,
        events,
        secretPrefix,
        secretCiphertext: encrypted.ciphertext,
        secretIv: encrypted.iv,
        secretAuthTag: encrypted.authTag,
        encryptionKeyVersion: encrypted.keyVersion,
        active: true,
        createdBySubject: input.actorSubject,
      },
    });

    return {
      id: row.id,
      url: row.url,
      events: row.events,
      secretPrefix: row.secretPrefix,
      active: row.active,
      createdAt: row.createdAt,
      signingSecret,
    };
  }

  async list(
    workspaceId: string,
    actorSubject: string,
  ): Promise<WebhookSummary[]> {
    await this.workspaceAccess.assertCan(
      actorSubject,
      workspaceId,
      WorkspacePermissions.PROVIDERS_READ,
    );

    const rows = await this.prisma.workspaceWebhook.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((row) => ({
      id: row.id,
      url: row.url,
      events: row.events,
      secretPrefix: row.secretPrefix,
      active: row.active,
      createdAt: row.createdAt,
    }));
  }

  async remove(
    workspaceId: string,
    actorSubject: string,
    id: string,
  ): Promise<void> {
    await this.workspaceAccess.assertCan(
      actorSubject,
      workspaceId,
      WorkspacePermissions.PROVIDERS_WRITE,
    );

    const row = await this.prisma.workspaceWebhook.findFirst({
      where: { id, workspaceId },
    });
    if (!row) {
      throw new AppError(ErrorCodes.NOT_FOUND, 'Webhook not found', 404);
    }

    await this.prisma.workspaceWebhook.delete({ where: { id: row.id } });
  }

  async testDelivery(
    workspaceId: string,
    actorSubject: string,
    id: string,
  ): Promise<{ ok: boolean; statusCode: number | null; deliveredAt: string }> {
    await this.workspaceAccess.assertCan(
      actorSubject,
      workspaceId,
      WorkspacePermissions.PROVIDERS_WRITE,
    );

    const row = await this.prisma.workspaceWebhook.findFirst({
      where: { id, workspaceId },
    });
    if (!row) {
      throw new AppError(ErrorCodes.NOT_FOUND, 'Webhook not found', 404);
    }

    const secret = this.requireSigningSecret(row);
    const deliveredAt = new Date().toISOString();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const body = JSON.stringify({
      event: 'webhook.test',
      workspaceId,
      webhookId: row.id,
      deliveredAt,
    });
    const signature = signWebhookPayload(secret, timestamp, body);

    try {
      const { statusCode } = await deliverSignedWebhook({
        url: row.url,
        headers: {
          'content-type': 'application/json',
          'x-aegora-signature': signature,
          'x-aegora-event': 'webhook.test',
        },
        body,
        policy: this.urlPolicy,
      });
      return {
        ok: statusCode >= 200 && statusCode < 300,
        statusCode,
        deliveredAt,
      };
    } catch {
      return { ok: false, statusCode: null, deliveredAt };
    }
  }

  /**
   * Records one delivery per subscribed endpoint and makes the first attempt.
   * Failures are retried by {@link retryDue}. Endpoints whose secret cannot be
   * opened are never sent unsigned.
   */
  async dispatchEvent(
    workspaceId: string,
    event: WebhookEventType,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const hooks = await this.prisma.workspaceWebhook.findMany({
      where: {
        workspaceId,
        active: true,
        events: { has: event },
        encryptionKeyVersion: { not: null },
      },
    });
    if (hooks.length === 0) return;

    const body = JSON.stringify({
      event,
      workspaceId,
      occurredAt: new Date().toISOString(),
      data: payload,
    });

    const outcomes = await Promise.allSettled(
      hooks.map(async (hook) => {
        const delivery = await this.prisma.webhookDelivery.create({
          data: {
            webhookId: hook.id,
            workspaceId,
            event,
            body,
            // Already claimed, so the sweep does not race this first attempt.
            nextAttemptAt: new Date(Date.now() + DELIVERY_LEASE_MS),
          },
        });
        await this.attempt(delivery, hook);
      }),
    );
    this.warnRejected(outcomes);
  }

  /** Sends every delivery whose retry time has come. */
  async retryDue(now: Date): Promise<void> {
    await this.prisma.webhookDelivery.deleteMany({
      where: {
        createdAt: { lt: new Date(now.getTime() - DELIVERY_RETENTION_MS) },
      },
    });
    const due = await this.prisma.webhookDelivery.findMany({
      where: { status: 'PENDING', nextAttemptAt: { lte: now } },
      orderBy: { nextAttemptAt: 'asc' },
      take: 50,
    });

    const outcomes = await Promise.allSettled(
      due.map(async (delivery) => {
        // Only one worker wins this, so a delivery is not sent twice at once.
        const claimed = await this.prisma.webhookDelivery.updateMany({
          where: {
            id: delivery.id,
            status: 'PENDING',
            nextAttemptAt: { lte: now },
          },
          data: {
            nextAttemptAt: new Date(now.getTime() + DELIVERY_LEASE_MS),
          },
        });
        if (claimed.count !== 1) return;
        const hook = await this.prisma.workspaceWebhook.findFirst({
          where: { id: delivery.webhookId, workspaceId: delivery.workspaceId },
        });
        if (!hook || !hook.active) {
          await this.giveUp(delivery.id, 'webhook is no longer active');
          return;
        }
        await this.attempt(delivery, hook);
      }),
    );
    this.warnRejected(outcomes);
  }

  async listDeliveries(
    workspaceId: string,
    actorSubject: string,
    webhookId: string,
  ): Promise<DeliverySummary[]> {
    await this.workspaceAccess.assertCan(
      actorSubject,
      workspaceId,
      WorkspacePermissions.PROVIDERS_READ,
    );
    const rows = await this.prisma.webhookDelivery.findMany({
      where: { workspaceId, webhookId },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
    return rows.map(toDeliverySummary);
  }

  async redeliver(
    workspaceId: string,
    actorSubject: string,
    webhookId: string,
    deliveryId: string,
  ): Promise<DeliverySummary> {
    await this.workspaceAccess.assertCan(
      actorSubject,
      workspaceId,
      WorkspacePermissions.PROVIDERS_WRITE,
    );
    const notFound = () =>
      new AppError(
        ErrorCodes.NOT_FOUND,
        'No failed delivery to send again',
        404,
      );
    const hook = await this.prisma.workspaceWebhook.findFirst({
      where: { id: webhookId, workspaceId },
    });
    if (!hook || !hook.active) throw notFound();

    const where = { id: deliveryId, webhookId, workspaceId };
    const claimed = await this.prisma.webhookDelivery.updateMany({
      where: { ...where, status: 'FAILED' },
      data: {
        status: 'PENDING',
        attempts: 0,
        nextAttemptAt: new Date(Date.now() + DELIVERY_LEASE_MS),
      },
    });
    if (claimed.count !== 1) throw notFound();

    const delivery = await this.prisma.webhookDelivery.findFirst({ where });
    if (!delivery) throw notFound();
    return toDeliverySummary(await this.attempt(delivery, hook));
  }

  /** One signed POST of a stored delivery, then records what happened. */
  private async attempt(
    delivery: StoredDelivery,
    hook: StoredWebhook,
  ): Promise<StoredDelivery> {
    const secret = this.openSigningSecret(hook);
    if (!secret) {
      this.logger.warn(
        `Not sending webhook ${hook.id}: signing secret unavailable`,
      );
      return this.giveUp(delivery.id, 'signing secret unavailable');
    }

    const timestamp = String(Math.floor(Date.now() / 1000));
    let statusCode: number | null = null;
    let failure: string | null = null;
    try {
      ({ statusCode } = await deliverSignedWebhook({
        url: hook.url,
        headers: {
          'content-type': 'application/json',
          'x-aegora-signature': signWebhookPayload(
            secret,
            timestamp,
            delivery.body,
          ),
          'x-aegora-event': delivery.event,
          // The same on every retry, so receivers can ignore repeats.
          'x-aegora-delivery': delivery.id,
        },
        body: delivery.body,
        policy: this.urlPolicy,
      }));
      if (statusCode < 200 || statusCode >= 300) {
        failure = `HTTP ${statusCode}`;
      }
    } catch (error) {
      // Our own messages name no URL; anything else could.
      const message = errorMessage(error);
      failure = /timed out|blocked address/.test(message)
        ? message
        : 'network error';
    }

    const attempts = delivery.attempts + 1;
    const delay = RETRY_DELAYS_MS[attempts - 1];
    const status = !failure
      ? 'DELIVERED'
      : attempts >= MAX_DELIVERY_ATTEMPTS
        ? 'FAILED'
        : 'PENDING';
    if (failure) {
      this.logger.warn(
        `Webhook ${hook.id} delivery ${delivery.id} attempt ${attempts} failed: ${failure}`,
      );
    }
    countWebhookAttempt(status);
    return this.prisma.webhookDelivery.update({
      where: { id: delivery.id },
      data: {
        status,
        attempts,
        lastStatusCode: statusCode,
        lastError: failure,
        deliveredAt: failure ? null : new Date(),
        ...(status === 'PENDING'
          ? { nextAttemptAt: new Date(Date.now() + delay) }
          : {}),
      },
    });
  }

  private giveUp(id: string, reason: string): Promise<StoredDelivery> {
    return this.prisma.webhookDelivery.update({
      where: { id },
      data: { status: 'FAILED', lastError: reason },
    });
  }

  private warnRejected(outcomes: PromiseSettledResult<unknown>[]): void {
    for (const outcome of outcomes) {
      if (outcome.status === 'rejected') {
        this.logger.warn(
          `Webhook delivery bookkeeping failed: ${errorMessage(outcome.reason)}`,
        );
      }
    }
  }

  private requireSigningSecret(row: StoredWebhook): string {
    if (row.encryptionKeyVersion === null) {
      throw new AppError(
        ErrorCodes.WEBHOOK_LEGACY_SECRET,
        'This webhook was created before signing secrets were recoverable. Delete it and create a new one.',
        409,
      );
    }
    const secret = this.openSigningSecret(row);
    if (!secret) {
      throw new AppError(
        ErrorCodes.WEBHOOK_SIGNING_UNAVAILABLE,
        'Webhook signing secret cannot be opened with the current key',
        503,
      );
    }
    return secret;
  }

  /** The plaintext `whsec_` value, or null if it cannot be opened. */
  private openSigningSecret(row: StoredWebhook): string | null {
    if (
      !this.secretKey ||
      row.encryptionKeyVersion !== WEBHOOK_SECRET_KEY_VERSION ||
      !row.secretCiphertext ||
      !row.secretIv ||
      !row.secretAuthTag
    ) {
      return null;
    }
    try {
      return decryptSigningSecret(
        {
          ciphertext: row.secretCiphertext,
          iv: row.secretIv,
          authTag: row.secretAuthTag,
        },
        this.secretKey,
        row.workspaceId,
      );
    } catch {
      return null;
    }
  }
}
