import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  WORKSPACE_ACCESS,
  type WorkspaceAccess,
} from '../identity/ports/workspace-access.port';
import { WorkspacePermissions } from '../identity/workspace-permissions';
import type { AccessTokenClaims } from '../identity/access-token-claims';
import type { ApiKeyVerifier } from '../identity/oidc-auth.guard';

export type ApiKeySummary = {
  id: string;
  name: string;
  agentId: string | null;
  keyPrefix: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
};

export type CreatedApiKey = ApiKeySummary & {
  secretKey: string;
};

export function hashApiKey(rawKey: string): string {
  return createHash('sha256').update(rawKey).digest('hex');
}

@Injectable()
export class ApiKeysService implements ApiKeyVerifier {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(WORKSPACE_ACCESS) private readonly workspaceAccess: WorkspaceAccess,
  ) {}

  async create(input: {
    workspaceId: string;
    actorSubject: string;
    name: string;
    agentId?: string | null;
  }): Promise<CreatedApiKey> {
    await this.workspaceAccess.assertCan(
      input.actorSubject,
      input.workspaceId,
      WorkspacePermissions.PROVIDERS_WRITE,
    );

    const name = input.name.trim();
    if (!name) {
      throw new AppError(
        ErrorCodes.VALIDATION_ERROR,
        'API key name is required',
        400,
      );
    }

    const secretKey = `agk_live_${randomBytes(24).toString('hex')}`;
    const keyPrefix = secretKey.slice(0, 16);
    const keyHash = hashApiKey(secretKey);

    const row = await this.prisma.workspaceApiKey.create({
      data: {
        workspaceId: input.workspaceId,
        agentId: input.agentId?.trim() || null,
        name,
        keyPrefix,
        keyHash,
        createdBySubject: input.actorSubject,
      },
    });

    return {
      id: row.id,
      name: row.name,
      agentId: row.agentId,
      keyPrefix: row.keyPrefix,
      createdAt: row.createdAt,
      lastUsedAt: row.lastUsedAt,
      revokedAt: row.revokedAt,
      secretKey,
    };
  }

  async list(
    workspaceId: string,
    actorSubject: string,
  ): Promise<ApiKeySummary[]> {
    await this.workspaceAccess.assertCan(
      actorSubject,
      workspaceId,
      WorkspacePermissions.PROVIDERS_READ,
    );

    const rows = await this.prisma.workspaceApiKey.findMany({
      where: { workspaceId },
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      agentId: row.agentId,
      keyPrefix: row.keyPrefix,
      createdAt: row.createdAt,
      lastUsedAt: row.lastUsedAt,
      revokedAt: row.revokedAt,
    }));
  }

  async revoke(
    workspaceId: string,
    actorSubject: string,
    id: string,
  ): Promise<void> {
    await this.workspaceAccess.assertCan(
      actorSubject,
      workspaceId,
      WorkspacePermissions.PROVIDERS_WRITE,
    );

    const row = await this.prisma.workspaceApiKey.findFirst({
      where: { id, workspaceId },
    });
    if (!row) {
      throw new AppError(ErrorCodes.NOT_FOUND, 'API key not found', 404);
    }

    if (row.revokedAt) return;

    await this.prisma.workspaceApiKey.update({
      where: { id: row.id },
      data: { revokedAt: new Date() },
    });
  }

  async verify(
    rawKey: string,
    workspaceHeader?: string,
  ): Promise<AccessTokenClaims> {
    const row = await this.prisma.workspaceApiKey.findUnique({
      where: { keyHash: hashApiKey(rawKey) },
    });
    if (!row || row.revokedAt !== null) {
      throw new AppError(
        ErrorCodes.UNAUTHORIZED,
        'Invalid or revoked API key',
        401,
      );
    }
    if (workspaceHeader && workspaceHeader !== row.workspaceId) {
      throw new AppError(
        ErrorCodes.WORKSPACE_ACCESS_DENIED,
        'API key does not match workspace',
        403,
      );
    }
    void this.prisma.workspaceApiKey
      .update({ where: { id: row.id }, data: { lastUsedAt: new Date() } })
      .catch(() => {});
    return { subject: row.createdBySubject };
  }
}
