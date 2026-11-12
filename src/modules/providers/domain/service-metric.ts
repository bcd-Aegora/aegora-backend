export type ServiceMetricRecord = {
  id: string;
  workspaceId: string;
  providerKey: string;
  settledCount: number;
  failedCount: number;
  lastOutcomeAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type SettlementOutcome = 'SETTLED' | 'FAILED';
