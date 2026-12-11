import { Injectable } from '@nestjs/common';
import { ethers } from 'ethers';
import type { ChainWriteResult } from '../../../infrastructure/blockchain/chain.port';
import type { WorkspaceApproverChainPort } from '../ports/workspace-approver-chain.port';

/**
 * Test double for the Registry approver writes. It mirrors the idempotency of
 * `RegistryV2Adapter`: a write that matches current state returns `alreadyDone`.
 */
@Injectable()
export class InMemoryWorkspaceApproverChain implements WorkspaceApproverChainPort {
  /** workspaceId -> active approver addresses (checksummed). */
  readonly approvers = new Map<string, Set<string>>();
  readonly thresholds = new Map<string, number>();
  /** Ordered log of effective (non-idempotent) writes, for ordering assertions. */
  readonly writes: string[] = [];
  private txCount = 0;

  clear(): void {
    this.approvers.clear();
    this.thresholds.clear();
    this.writes.length = 0;
    this.txCount = 0;
  }

  activeApprovers(workspaceId: string): string[] {
    return [...(this.approvers.get(workspaceId) ?? [])].sort();
  }

  async setApprover(input: {
    workspaceId: string;
    approver: string;
    active: boolean;
  }): Promise<ChainWriteResult> {
    const approver = ethers.getAddress(input.approver);
    const set = this.approvers.get(input.workspaceId) ?? new Set<string>();
    const current = set.has(approver);
    if (current === input.active) {
      return { txHash: null, blockNumber: 0, alreadyDone: true };
    }
    if (input.active) {
      set.add(approver);
    } else {
      set.delete(approver);
    }
    this.approvers.set(input.workspaceId, set);
    this.writes.push(
      `${input.active ? 'activate' : 'deactivate'}:${approver}`,
    );
    return this.tx();
  }

  async setThreshold(input: {
    workspaceId: string;
    threshold: number;
  }): Promise<ChainWriteResult> {
    if (this.thresholds.get(input.workspaceId) === input.threshold) {
      return { txHash: null, blockNumber: 0, alreadyDone: true };
    }
    this.thresholds.set(input.workspaceId, input.threshold);
    this.writes.push(`threshold:${input.threshold}`);
    return this.tx();
  }

  private tx(): ChainWriteResult {
    this.txCount += 1;
    return {
      txHash: `0x${this.txCount.toString(16).padStart(64, '0')}`,
      blockNumber: this.txCount,
      alreadyDone: false,
    };
  }
}
