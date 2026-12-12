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
import { deliverSignedWebhook } from './webhook-delivery';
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
   * Best-effort fan-out of a signed webhook event to all active workspace
   * endpoints subscribed to `event`. Never throws into the caller's flow.
   * Endpoints whose secret cannot be opened are skipped, never sent unsigned.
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

    const timestamp = String(Math.floor(Date.now() / 1000));
    const body = JSON.stringify({
      event,
      workspaceId,
      occurredAt: new Date().toISOString(),
      data: payload,
    });

    await Promise.allSettled(
      hooks.map(async (hook) => {
        const secret = this.openSigningSecret(hook);
        if (!secret) {
          this.logger.warn(
            `Skipping webhook ${hook.id}: signing secret unavailable`,
          );
          return;
        }
        try {
          await deliverSignedWebhook({
            url: hook.url,
            headers: {
              'content-type': 'application/json',
              'x-aegora-signature': signWebhookPayload(secret, timestamp, body),
              'x-aegora-event': event,
            },
            body,
            policy: this.urlPolicy,
          });
        } catch (error) {
          // Log the reason only. The URL can carry tokens, so it is omitted.
          this.logger.warn(
            `Webhook ${hook.id} delivery failed: ${errorMessage(error)}`,
          );
        }
      }),
    );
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
