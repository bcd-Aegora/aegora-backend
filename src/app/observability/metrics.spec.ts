import { metrics } from '@opentelemetry/api';
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from '@opentelemetry/sdk-metrics';
import { countDecision, countPayment, countWebhookAttempt } from './metrics';

describe('business metrics', () => {
  it('counts outcomes by name, with no identifiers', async () => {
    const exporter = new InMemoryMetricExporter(
      AggregationTemporality.CUMULATIVE,
    );
    const reader = new PeriodicExportingMetricReader({ exporter });
    const provider = new MeterProvider({ readers: [reader] });
    metrics.setGlobalMeterProvider(provider);

    countDecision('ALLOW');
    countDecision('ALLOW');
    countPayment('SETTLED');
    countWebhookAttempt('FAILED');
    await provider.forceFlush();

    const points = exporter
      .getMetrics()
      .flatMap((batch) => batch.scopeMetrics)
      .flatMap((scope) => scope.metrics)
      .flatMap((metric) =>
        metric.dataPoints.map((point) => [
          metric.descriptor.name,
          point.attributes,
          point.value,
        ]),
      );
    expect(points).toEqual([
      ['aegora.preflight.decisions', { outcome: 'ALLOW' }, 2],
      ['aegora.payments', { outcome: 'SETTLED' }, 1],
      ['aegora.webhook.attempts', { outcome: 'FAILED' }, 1],
    ]);

    await provider.shutdown();
    metrics.disable();
  });
});
