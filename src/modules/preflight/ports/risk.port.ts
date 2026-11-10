import type { RiskSnapshot } from '../../policies/domain/evaluate-policy';

export const RISK_PORT = Symbol('RISK_PORT');

export type RiskLookup = {
  workspaceId: string;
  agentId: string;
  requestFingerprint: string;
};

export type RiskPort = {
  getRiskSnapshot(lookup: RiskLookup): Promise<RiskSnapshot>;
};
