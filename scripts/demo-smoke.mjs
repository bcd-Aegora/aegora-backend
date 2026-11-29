#!/usr/bin/env node
/**
 * Reproducible demo smoke against a running Aegora API (PRD §10).
 *
 * Prerequisites:
 *   docker compose up -d && npx prisma migrate deploy && npm run start:dev
 *   JWT_ISSUER empty (Bearer dev), catalog via POST /v1/dev/bootstrap
 *
 * Usage:
 *   node scripts/demo-smoke.mjs
 *   AEGORA_API_BASE=http://localhost:4000 node scripts/demo-smoke.mjs
 */
const BASE = (process.env.AEGORA_API_BASE ?? 'http://localhost:4000').replace(
  /\/$/,
  '',
);
const WORKSPACE = process.env.AEGORA_WORKSPACE_ID ?? 'ws_demo';
const TOKEN = process.env.AEGORA_API_TOKEN ?? 'dev';

const rules = {
  dailyBudgetBaseUnits: '10000000',
  perTransactionMaxBaseUnits: '250000',
  approvalThresholdBaseUnits: '100000',
  allowedAssets: ['USDC'],
  allowedNetworks: ['eip155:84532'],
  allowedCategories: ['data'],
  velocityLimitPerHour: 50,
};

async function api(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${TOKEN}`,
      'x-workspace-id': WORKSPACE,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    const err = new Error(
      `${method} ${path} → ${res.status}: ${JSON.stringify(json)}`,
    );
    err.status = res.status;
    err.body = json;
    throw err;
  }
  return json;
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function stamp() {
  return `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
}

async function main() {
  console.log(`Demo smoke → ${BASE} workspace=${WORKSPACE}`);

  await api('GET', '/health/live');
  await api('POST', '/v1/dev/bootstrap');

  const agent = await api('POST', '/v1/agents', {
    name: `DemoBot ${stamp()}`,
  });
  await api('POST', `/v1/agents/${agent.id}/policies`, { rules });

  // --- ALLOW → settle → receipt → timeline ---
  const allowKey = `demo-allow-${stamp()}`;
  const allow = await api('POST', '/v1/preflight', {
    agentId: agent.id,
    idempotencyKey: allowKey,
    amountBaseUnits: '50000',
    asset: 'USDC',
    network: 'eip155:84532',
    providerId: 'prov_demo',
    category: 'data',
  });
  assert(allow.decision === 'ALLOW', `expected ALLOW, got ${allow.decision}`);
  const settled = await api('POST', '/v1/payments/settle', {
    paymentRequestId: allow.requestId,
  });
  assert(settled.status === 'SETTLED', `expected SETTLED, got ${settled.status}`);
  const receipt = await api(
    'GET',
    `/v1/receipts/by-payment-request/${allow.requestId}`,
  );
  assert(receipt.receiptHash, 'receipt hash missing');
  const timeline = await api(
    'GET',
    `/v1/audit/timeline/${allow.requestId}`,
  );
  assert(
    timeline.steps?.some((s) => s.id === 'receipt' && s.state === 'done'),
    'timeline missing done receipt step',
  );
  console.log('✓ ALLOW settle + receipt + timeline', {
    requestId: allow.requestId,
    policyVersion: allow.policyVersion,
    receiptHash: receipt.receiptHash.slice(0, 12) + '…',
    anchorStatus: receipt.anchorStatus,
  });

  // --- REVIEW → approve → settle ---
  const review = await api('POST', '/v1/preflight', {
    agentId: agent.id,
    idempotencyKey: `demo-review-${stamp()}`,
    amountBaseUnits: '150000',
    asset: 'USDC',
    network: 'eip155:84532',
    providerId: 'prov_demo',
    category: 'data',
  });
  assert(review.decision === 'REVIEW', `expected REVIEW, got ${review.decision}`);
  assert(review.approvalId, 'REVIEW missing approvalId');
  await api('POST', `/v1/approvals/${review.approvalId}/approve`, {
    note: 'demo smoke',
  });
  const reviewSettled = await api('POST', '/v1/payments/settle', {
    paymentRequestId: review.requestId,
  });
  assert(
    reviewSettled.status === 'SETTLED',
    `expected REVIEW settle SETTLED, got ${reviewSettled.status}`,
  );
  console.log('✓ REVIEW → approve → settle', {
    requestId: review.requestId,
    approvalId: review.approvalId,
  });

  // --- BLOCK (per-tx limit) ---
  const block = await api('POST', '/v1/preflight', {
    agentId: agent.id,
    idempotencyKey: `demo-block-${stamp()}`,
    amountBaseUnits: '500000',
    asset: 'USDC',
    network: 'eip155:84532',
    providerId: 'prov_demo',
    category: 'data',
  });
  assert(block.decision === 'BLOCK', `expected BLOCK, got ${block.decision}`);
  assert(
    block.reasonCodes?.includes('PER_TX_LIMIT_EXCEEDED'),
    `expected PER_TX_LIMIT_EXCEEDED, got ${block.reasonCodes}`,
  );
  console.log('✓ BLOCK per-tx limit', { reasonCodes: block.reasonCodes });

  // --- DUPLICATE_REQUEST (same fingerprint, new idempotency key) ---
  const body = {
    agentId: agent.id,
    amountBaseUnits: '60000',
    asset: 'USDC',
    network: 'eip155:84532',
    providerId: 'prov_demo',
    category: 'data',
  };
  await api('POST', '/v1/preflight', {
    ...body,
    idempotencyKey: `demo-dup-a-${stamp()}`,
  });
  const dup = await api('POST', '/v1/preflight', {
    ...body,
    idempotencyKey: `demo-dup-b-${stamp()}`,
  });
  assert(dup.decision === 'BLOCK', `expected duplicate BLOCK, got ${dup.decision}`);
  assert(
    dup.reasonCodes?.includes('DUPLICATE_REQUEST'),
    `expected DUPLICATE_REQUEST, got ${dup.reasonCodes}`,
  );
  console.log('✓ DUPLICATE_REQUEST blocked', { reasonCodes: dup.reasonCodes });

  console.log('\nDemo smoke passed (ALLOW, REVIEW, BLOCK, duplicate).');
}

main().catch((err) => {
  console.error('\nDemo smoke FAILED');
  console.error(err.message || err);
  process.exit(1);
});
