#!/usr/bin/env node
/**
 * Reproducible demo smoke against a running Aegora API (PRD §10).
 *
 * Prerequisites:
 *   docker compose up -d && npx prisma migrate deploy && npm run start:dev
 *   JWT_ISSUER empty (Bearer dev), catalog via POST /v1/dev/bootstrap
 *
 * Optional on-chain evidence (local Hardhat):
 *   See docs/HARDHAT_EVIDENCE.md then:
 *   AEGORA_EXPECT_CHAIN_ANCHOR=1 node scripts/demo-smoke.mjs
 *
 * Usage:
 *   node scripts/demo-smoke.mjs
 *   AEGORA_API_BASE=http://localhost:4000 node scripts/demo-smoke.mjs
 */
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = (process.env.AEGORA_API_BASE ?? 'http://localhost:4000').replace(
  /\/$/,
  '',
);
const WORKSPACE = process.env.AEGORA_WORKSPACE_ID ?? 'ws_demo';
const TOKEN = process.env.AEGORA_API_TOKEN ?? 'dev';
const EXPECT_CHAIN_ANCHOR =
  (process.env.AEGORA_EXPECT_CHAIN_ANCHOR ?? '').trim() === '1';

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

/**
 * Settle a payment request. With on-chain payments the API refuses a request
 * whose agent, provider or policy is not on the local chain yet and names the
 * setup command: run it, then try once more.
 */
async function settle(paymentRequestId) {
  const attempt = () =>
    api('POST', '/v1/payments/settle', { paymentRequestId });
  try {
    return await attempt();
  } catch (err) {
    const message = String(err?.body?.error?.message ?? err.message);
    if (
      !/npm run chain:setup|Agent has no on-chain spending limits configured|Agent has insufficient SpendVault balance|remaining on-chain daily spending limit/i.test(
        message,
      )
    ) {
      throw err;
    }
    execFileSync(
      process.execPath,
      ['dist/scripts/chain-setup-local.js', paymentRequestId],
      { cwd: BACKEND_ROOT, stdio: 'inherit' },
    );
    return attempt();
  }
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
  const settled = await settle(allow.requestId);
  assert(
    settled.status === 'SETTLED',
    `expected SETTLED, got ${settled.status}`,
  );
  const receipt = await api(
    'GET',
    `/v1/receipts/by-payment-request/${allow.requestId}`,
  );
  assert(receipt.receiptHash, 'receipt hash missing');
  if (EXPECT_CHAIN_ANCHOR) {
    assert(
      receipt.anchorStatus === 'ANCHORED',
      `expected chain ANCHORED, got ${receipt.anchorStatus} (${receipt.anchorDetail ?? receipt.anchorReference})`,
    );
    assert(
      typeof receipt.anchorReference === 'string' &&
        !receipt.anchorReference.startsWith('inprocess:'),
      `expected registry tx/ref, got ${receipt.anchorReference}`,
    );
  }
  const timeline = await api('GET', `/v1/audit/timeline/${allow.requestId}`);
  assert(
    timeline.steps?.some((s) => s.id === 'receipt' && s.state === 'done'),
    'timeline missing done receipt step',
  );
  console.log('✓ ALLOW settle + receipt + timeline', {
    requestId: allow.requestId,
    policyVersion: allow.policyVersion,
    receiptHash: receipt.receiptHash.slice(0, 12) + '…',
    anchorStatus: receipt.anchorStatus,
    anchorReference: receipt.anchorReference,
    settlementReference: settled.settlementReference,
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
  assert(
    review.decision === 'REVIEW',
    `expected REVIEW, got ${review.decision}`,
  );
  assert(review.approvalId, 'REVIEW missing approvalId');
  await api('POST', `/v1/approvals/${review.approvalId}/approve`, {
    note: 'demo smoke',
  });
  const reviewSettled = await settle(review.requestId);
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
  assert(
    dup.decision === 'BLOCK',
    `expected duplicate BLOCK, got ${dup.decision}`,
  );
  assert(
    dup.reasonCodes?.includes('DUPLICATE_REQUEST'),
    `expected DUPLICATE_REQUEST, got ${dup.reasonCodes}`,
  );
  console.log('✓ DUPLICATE_REQUEST blocked', { reasonCodes: dup.reasonCodes });

  console.log(
    EXPECT_CHAIN_ANCHOR
      ? '\nDemo smoke passed (ALLOW+chain anchor, REVIEW, BLOCK, duplicate).'
      : '\nDemo smoke passed (ALLOW, REVIEW, BLOCK, duplicate).',
  );
}

main().catch((err) => {
  console.error('\nDemo smoke FAILED');
  console.error(err.message || err);
  process.exit(1);
});
