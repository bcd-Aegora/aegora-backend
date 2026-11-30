import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type {
  ProviderSnapshot,
  ProviderSnapshotReader,
} from '../ports/provider-snapshot.reader';

@Injectable()
export class PrismaProviderSnapshotReader implements ProviderSnapshotReader {
  constructor(private readonly prisma: PrismaService) {}

  async getByServiceId(
    workspaceId: string,
    serviceId: string,
  ): Promise<ProviderSnapshot | null> {
    const service = await this.prisma.paidService.findFirst({
      where: { id: serviceId, workspaceId },
    });
    if (!service) {
      return null;
    }
    const provider = await this.prisma.provider.findFirst({
      where: { id: service.providerId, workspaceId },
    });
    if (!provider) {
      return null;
    }
    return {
      serviceId: service.id,
      workspaceId: service.workspaceId,
      providerKey: service.externalKey,
      payTo: service.payTo,
      serviceStatus: service.status,
      providerStatus: provider.status,
      providerVerified: provider.verified,
    };
  }
}
