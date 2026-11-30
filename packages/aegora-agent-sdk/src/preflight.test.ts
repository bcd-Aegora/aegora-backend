import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPreflightRequest } from './preflight';
import { newIdempotencyKey, shouldRotateKey } from './idempotency';
import { AegoraApiError } from './errors';

test('buildPreflightRequest accepts a valid body', () => {
  const result = buildPreflightRequest({
    agentId: 'agt_1',
    providerId: 'prov_demo',
    amountBaseUnits: '50000',
    asset: 'USDC',
    network: 'eip155:84532',
    idempotencyKey: 'pf_1',
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.body.amountBaseUnits, '50000');
  }
});

test('buildPreflightRequest sends a trimmed order ID', () => {
  const result = buildPreflightRequest({
    agentId: 'agt_1',
    providerId: 'prov_demo',
    amountBaseUnits: '50000',
    asset: 'USDC',
    network: 'eip155:84532',
    idempotencyKey: 'pf_1',
    orderId: ' order-1 ',
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.body.orderId, 'order-1');
  }
});

test('buildPreflightRequest rejects leading-zero amounts', () => {
  const result = buildPreflightRequest({
    agentId: 'agt_1',
    providerId: 'prov_demo',
    amountBaseUnits: '050000',
    asset: 'USDC',
    network: 'eip155:84532',
    idempotencyKey: 'pf_1',
  });
  assert.equal(result.ok, false);
});

test('shouldRotateKey only after definite HTTP rejections', () => {
  assert.equal(shouldRotateKey(null), true);
  assert.equal(
    shouldRotateKey(
      new AegoraApiError(400, {
        code: 'VALIDATION',
        message: 'bad',
        correlationId: 'c1',
      }),
    ),
    true,
  );
  assert.equal(
    shouldRotateKey(
      new AegoraApiError(500, {
        code: 'INTERNAL',
        message: 'oops',
        correlationId: 'c1',
      }),
    ),
    false,
  );
});

test('newIdempotencyKey is non-empty', () => {
  assert.match(newIdempotencyKey(), /^pf_/);
});
