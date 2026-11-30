import type { RiskSnapshot } from '../../policies/domain/evaluate-policy';

export const RISK_PORT = Symbol('RISK_PORT');

export type RiskLookup = {
  workspaceId: string;
  agentId: string;
  requestFingerprint: string;
  providerId: string;
  orderId: string | null;
  activePolicyVersion: number;
  amountBaseUnits: string;
  /** Catalog payTo for this intent when known; null skips recipient comparison. */
  payTo: string | null;
};

export type RiskPort = {
  getRiskSnapshot(lookup: RiskLookup): Promise<RiskSnapshot>;
};
