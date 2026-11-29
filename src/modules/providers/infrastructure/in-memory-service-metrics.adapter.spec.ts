import { InMemoryServiceMetricsAdapter } from './in-memory-service-metrics.adapter';

describe('InMemoryServiceMetricsAdapter', () => {
  it('increments settled and failed counts independently', async () => {
    const metrics = new InMemoryServiceMetricsAdapter();
    await metrics.recordOutcome({
      workspaceId: 'ws_1',
      providerKey: 'prov_demo',
      outcome: 'SETTLED',
    });
    await metrics.recordOutcome({
      workspaceId: 'ws_1',
      providerKey: 'prov_demo',
      outcome: 'SETTLED',
    });
    const failed = await metrics.recordOutcome({
      workspaceId: 'ws_1',
      providerKey: 'prov_demo',
      outcome: 'FAILED',
    });

    expect(failed.settledCount).toBe(2);
    expect(failed.failedCount).toBe(1);
    expect(failed.lastOutcomeAt).toBeTruthy();
  });
});
