import { Injectable } from '@nestjs/common';
import type {
  ProviderSnapshot,
  ProviderSnapshotReader,
} from '../ports/provider-snapshot.reader';

@Injectable()
export class InMemoryProviderSnapshotReader implements ProviderSnapshotReader {
  private readonly byServiceId = new Map<string, ProviderSnapshot>();

  set(snapshot: ProviderSnapshot): void {
    this.byServiceId.set(snapshot.serviceId, snapshot);
  }

  async getByServiceId(
    workspaceId: string,
    serviceId: string,
  ): Promise<ProviderSnapshot | null> {
    const row = this.byServiceId.get(serviceId);
    if (!row || row.workspaceId !== workspaceId) {
      return null;
    }
    return row;
  }
}
