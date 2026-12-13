import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { AegoraApiError } from '@aegora/agent-sdk';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { readConfig } from './config';
import { createServer, type PaymentClient } from './server';

const env = {
  AEGORA_API_URL: 'http://localhost:4000',
  AEGORA_API_KEY: 'agk_test',
  AEGORA_WORKSPACE_ID: 'ws_demo',
  AEGORA_AGENT_ID: 'agt_1',
};
const purchase = {
  providerId: 'prov_demo',
  amountBaseUnits: '50000',
  orderId: 'order-1',
};

async function connect(
  decision: 'ALLOW' | 'REVIEW' | 'BLOCK',
  settleStatus = 'SETTLED',
) {
  const calls = {
    keys: [] as string[],
    settled: [] as string[],
    logs: [] as string[],
  };
  const fake: PaymentClient = {
    preflight: (body) => {
      calls.keys.push(body.idempotencyKey);
      assert.equal(body.agentId, 'agt_1');
      assert.equal(body.network, 'eip155:84532');
      return Promise.resolve({
        requestId: 'prq_1',
        decisionId: 'dec_1',
        decision,
        reasonCodes: [],
        policyId: 'pol_1',
        policyVersion: 1,
        policyHash: 'hash',
        approvalId: decision === 'REVIEW' ? 'apr_1' : null,
        evaluatedAt: '2026-12-14T00:00:00.000Z',
        correlationId: null,
      });
    },
    settle: (paymentRequestId) => {
      calls.settled.push(paymentRequestId);
      return Promise.resolve({
        id: 'txn_1',
        status: settleStatus,
        paymentRequestId,
        settlementReference: `0x${'a'.repeat(64)}`,
        amountBaseUnits: '50000',
        asset: 'USDC',
        network: 'eip155:84532',
      });
    },
    getApproval: () =>
      Promise.reject(
        new AegoraApiError(404, {
          code: 'APPROVAL_NOT_FOUND',
          message: 'Approval not found',
          correlationId: 'c1',
        }),
      ),
  };
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createServer(readConfig(env), fake, (line) =>
    calls.logs.push(line),
  ).connect(serverSide);
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(clientSide);
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await client.callTool({ name, arguments: args });
    const [first] = result.content as Array<{ text: string }>;
    return { text: first.text, isError: result.isError === true };
  };
  return { calls, call };
}

describe('aegora MCP server', () => {
  it('logs each call without the API key or the arguments', async () => {
    const { call, calls } = await connect('ALLOW');
    await call('request_payment', purchase);

    assert.equal(calls.logs.length, 1);
    const line = JSON.parse(calls.logs[0]) as Record<string, unknown>;
    assert.equal(line.tool, 'request_payment');
    assert.equal(line.paid, true);
    assert.equal(line.paymentRequestId, 'prq_1');
    assert.doesNotMatch(calls.logs[0], /agk_test|order-1|prov_demo/);
  });

  it('pays an allowed request and reports the transaction hash', async () => {
    const { call, calls } = await connect('ALLOW');

    const result = await call('request_payment', purchase);

    assert.equal(JSON.parse(result.text).paid, true);
    assert.match(result.text, /0xaaaa/);
    assert.deepEqual(calls.settled, ['prq_1']);
  });

  for (const decision of ['REVIEW', 'BLOCK'] as const) {
    it(`never settles a ${decision}`, async () => {
      const { call, calls } = await connect(decision);

      const result = await call('request_payment', purchase);

      assert.equal(JSON.parse(result.text).paid, false);
      assert.equal(result.isError, decision === 'BLOCK');
      assert.deepEqual(calls.settled, []);
    });
  }

  it('does not call an uncertain payment paid', async () => {
    const { call } = await connect('ALLOW', 'UNCERTAIN');

    const result = await call('request_payment', purchase);

    assert.equal(JSON.parse(result.text).paid, false);
    assert.equal(result.isError, true);
  });

  it('reuses the key for the same purchase and not for a new attempt', async () => {
    const { call, calls } = await connect('REVIEW');

    await call('request_payment', purchase);
    await call('request_payment', purchase);
    await call('request_payment', { ...purchase, attempt: 2 });

    assert.equal(calls.keys[0], calls.keys[1]);
    assert.notEqual(calls.keys[0], calls.keys[2]);
  });

  it('passes on the API error code', async () => {
    const { call } = await connect('ALLOW');

    const result = await call('check_approval', { approvalId: 'apr_x' });

    assert.equal(result.isError, true);
    assert.match(result.text, /APPROVAL_NOT_FOUND/);
  });

  it('refuses mainnet and plain http to a remote host', () => {
    assert.throws(
      () => readConfig({ ...env, AEGORA_NETWORK: 'eip155:8453' }),
      /test network/,
    );
    assert.throws(
      () => readConfig({ ...env, AEGORA_API_URL: 'http://api.example.com' }),
      /https/,
    );
  });
});
