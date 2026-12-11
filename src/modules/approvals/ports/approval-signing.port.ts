import type { TypedDataDomain } from 'ethers';

export const APPROVAL_SIGNING_CONTEXT = Symbol('APPROVAL_SIGNING_CONTEXT');

export type ApprovalSigningPaymentContext = {
  paymentId: string;
  workspaceId: string;
  agentId: string;
  providerId: string;
  payTo: string;
  assetAddress: string;
  amountBaseUnits: string;
  policyHash: string;
  policyVersion: number;
  requestFingerprint: string;
  domain: TypedDataDomain;
};

export type OnChainApproverCheck = {
  isActiveOnChain: boolean;
  syncPending: boolean;
};

export interface ApprovalSigningContextPort {
  isRpcV2Mode(): boolean;

  loadSigningContext(input: {
    approvalId: string;
    workspaceId: string;
  }): Promise<ApprovalSigningPaymentContext>;

  getCallerLinkedWallet(userSubject: string): Promise<string | null>;

  checkOnChainApprover(input: {
    workspaceId: string;
    userSubject: string;
    approverAddress: string;
  }): Promise<OnChainApproverCheck>;
}
