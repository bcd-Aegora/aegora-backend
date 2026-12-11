import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import type { AccessTokenClaims } from '../identity/access-token-claims';
import {
  apiKeySubject,
  normalizeApiKeyScopes,
} from '../identity/api-key-principal';
import type { ApiKeyVerifier } from '../identity/oidc-auth.guard';
import {
  WORKSPACE_ACCESS,
  type WorkspaceAccess,
} from '../identity/ports/workspace-access.port';
import {
  WorkspacePermissions,
  type WorkspacePermission,
} from '../identity/workspace-permissions';

export type ApiKeySummary = {
  id: string;
  name: string;
  agentId: string | null;
  scopes: WorkspacePermission[];
  keyPrefix: string;
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
};

export type CreatedApiKey = ApiKeySummary & {
  secretKey: string;
};

type ApiKeyRow = {
  id: string;
  name: string;
  agentId: string | null;
  keyPrefix: string;
  scopes: string[];
  createdAt: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
};

export function hashApiKey(rawKey: string): string {
  return createHash('sha256').update(rawKey).digest('hex');
}

function toSummary(row: ApiKeyRow): ApiKeySummary {
  return {
    id: row.id,
    name: row.name,
    agentId: row.agentId,
    scopes: row.scopes as WorkspacePermission[],
    keyPrefix: row.keyPrefix,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
    revokedAt: row.revokedAt,
  };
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
    scopes: readonly string[];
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

    const scopes = normalizeApiKeyScopes(input.scopes);
    // No escalation: a key can carry only what its creator could do directly.
    for (const scope of scopes) {
      await this.workspaceAccess.assertCan(
        input.actorSubject,
        input.workspaceId,
        scope,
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
        scopes,
        createdBySubject: input.actorSubject,
      },
    });

    return {
      ...toSummary(row),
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

    return rows.map(toSummary);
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

  /**
   * Authenticates a raw key. The caller becomes the key's own principal, so
   * permission checks use the key's scopes, not the creator's role.
   */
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
    return {
      subject: apiKeySubject(row.id),
      workspaceId: row.workspaceId,
      apiKey: { id: row.id, agentId: row.agentId },
    };
  }
}
