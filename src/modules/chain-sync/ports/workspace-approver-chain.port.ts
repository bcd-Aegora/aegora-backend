import type { ChainWriteResult } from '../../../infrastructure/blockchain/chain.port';

export const WORKSPACE_APPROVER_CHAIN_PORT = Symbol(
  'WORKSPACE_APPROVER_CHAIN_PORT',
);

/**
 * Registry writes for a workspace's REVIEW approver set (`REGISTRAR_ROLE`).
 * Both calls are idempotent: a call that matches on-chain state returns `alreadyDone`.
 */
export type WorkspaceApproverChainPort = {
  setApprover(input: {
    workspaceId: string;
    approver: string;
    active: boolean;
  }): Promise<ChainWriteResult>;
  setThreshold(input: {
    workspaceId: string;
    threshold: number;
  }): Promise<ChainWriteResult>;
};
