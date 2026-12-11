import { createHash, createHmac, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  WORKSPACE_ACCESS,
  type WorkspaceAccess,
} from '../identity/ports/workspace-access.port';
import { WorkspacePermissions } from '../identity/workspace-permissions';
import type { WebhookEventType } from './dto/webhook.dto';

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

export function signWebhookPayload(
  secret: string,
  timestamp: string,
  body: string,
): string {
  const sig = createHmac('sha256', secret)
    .update(`${timestamp}.${body}`)
    .digest('hex');
  return `t=${timestamp},v1=${sig}`;
}

@Injectable()
export class WebhooksService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(WORKSPACE_ACCESS) private readonly workspaceAccess: WorkspaceAccess,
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

    const url = input.url.trim();
    const events = [...new Set(input.events)];
    const signingSecret = `whsec_${randomBytes(24).toString('hex')}`;
    const secretPrefix = signingSecret.slice(0, 14);
    const secretHash = createHash('sha256').update(signingSecret).digest('hex');

    const row = await this.prisma.workspaceWebhook.create({
      data: {
        workspaceId: input.workspaceId,
        url,
        events,
        secretPrefix,
        secretHash,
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

  async list(workspaceId: string, actorSubject: string): Promise<WebhookSummary[]> {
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
}
