import { metrics, type Counter } from '@opentelemetry/api';

/**
 * Business counters, exported over OTLP when `OTEL_ENABLED=true` and no-ops otherwise. Attributes
 * are a few fixed values: never workspace, payment or wallet identifiers.
 */
const counters = new Map<string, Counter>();

function count(name: string, outcome: string): void {
  let counter = counters.get(name);
  if (!counter) {
    // Created on first use: the meter provider is registered when telemetry starts.
    counter = metrics.getMeter('aegora').createCounter(name);
    counters.set(name, counter);
  }
  counter.add(1, { outcome });
}

export const countDecision = (decision: 'ALLOW' | 'REVIEW' | 'BLOCK') =>
  count('aegora.preflight.decisions', decision);

export const countPayment = (outcome: 'SETTLED' | 'FAILED' | 'UNCERTAIN') =>
  count('aegora.payments', outcome);

export const countWebhookAttempt = (
  outcome: 'DELIVERED' | 'PENDING' | 'FAILED',
) => count('aegora.webhook.attempts', outcome);
