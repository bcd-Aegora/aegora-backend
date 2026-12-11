import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import type { AccessTokenClaims } from '../identity/access-token-claims';
import type { ApiKeyVerifier } from '../identity/oidc-auth.guard';
import { hashApiKey } from './api-keys.service';

@Injectable()
export class PrismaApiKeyVerifier implements ApiKeyVerifier {
  constructor(private readonly prisma: PrismaService) {}

  async verify(
    rawKey: string,
    workspaceHeader?: string,
  ): Promise<AccessTokenClaims> {
    const key = await this.prisma.workspaceApiKey.findUnique({
      where: { keyHash: hashApiKey(rawKey) },
    });
    if (!key || key.revokedAt !== null) {
      throw new UnauthorizedException('Invalid or revoked API key');
    }
    if (workspaceHeader && workspaceHeader !== key.workspaceId) {
      throw new UnauthorizedException('API key does not match workspace');
    }
    void this.prisma.workspaceApiKey
      .update({
        where: { id: key.id },
        data: { lastUsedAt: new Date() },
      })
      .catch(() => {});
    return {
      subject: key.createdBySubject,
    };
  }
}
