import { Injectable } from '@nestjs/common';
import { VaultRefill } from '../../chain-sync/application/vault-refill';
import type { VaultRefillPort } from '../ports/vault-refill.port';

@Injectable()
export class ChainSyncVaultRefill implements VaultRefillPort {
  constructor(private readonly refill: VaultRefill) {}

  request(input: { workspaceId: string; agentId: string }): Promise<void> {
    return this.refill.request(input);
  }
}
