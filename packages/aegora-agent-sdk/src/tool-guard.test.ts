import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { PreflightResult } from './client';
import { ReasonCodes } from './reason-codes';
import { createPaymentGuard, guardToolExecution } from './tool-guard';

const BASE_INPUT = {
  agentId: 'agent_treasury_1',
  providerId: 'prov_openai_api',
  amountBaseUnits: '5000000',
  asset: 'USDC',
  network: 'base-sepolia',
  idempotencyKey: 'idem_demo_001',
};

function makePreflight(overrides: Partial<PreflightResult>): PreflightResult {
  return {
    requestId: 'req_1',
    decisionId: 'dec_1',
    decision: 'ALLOW',
    reasonCodes: [ReasonCodes.ALLOW_WITHIN_POLICY],
    policyId: 'pol_1',
    policyVersion: 3,
    policyHash: '0x' + 'ab'.repeat(32),
    approvalId: null,
    evaluatedAt: '2026-12-10T00:00:00.000Z',
    correlationId: null,
    ...overrides,
  };
}

describe('guardToolExecution / createPaymentGuard', () => {
  it('invokes underlying wallet callback once on ALLOW and returns prompt-safe summary', async () => {
    let walletCalls = 0;
    const client = {
      preflight: async (): Promise<PreflightResult> =>
        makePreflight({ requestId: 'req_allow_1', decision: 'ALLOW' }),
    };

    const outcome = await guardToolExecution(client, BASE_INPUT, async (pf) => {
      walletCalls += 1;
      return { txHash: '0xabc123', requestId: pf.requestId, apiKey: 'sk-secret-value' };
    });

    assert.equal(outcome.allowed, true);
    assert.equal(outcome.decision, 'ALLOW');
    assert.equal(walletCalls, 1);
    assert.equal(outcome.result.txHash, '0xabc123');
    // Prompt summary must redact credential-shaped fields
    const summaryResult = outcome.promptSummary.result as Record<string, unknown>;
    assert.equal(summaryResult.apiKey, '[REDACTED]');
  });

  it('stops a prompt-injected BLOCK payment BEFORE the underlying wallet is ever called', async () => {
    let walletCalls = 0;
    const client = {
      preflight: async (): Promise<PreflightResult> =>
        makePreflight({
          requestId: 'req_block_1',
          decision: 'BLOCK',
          reasonCodes: [ReasonCodes.PROVIDER_BLOCKED],
        }),
    };

    const outcome = await guardToolExecution(
      client,
      { ...BASE_INPUT, providerId: 'prov_attacker_wallet' },
      async () => {
        walletCalls += 1;
        return { txHash: '0xshould_never_happen' };
      },
    );

    assert.equal(outcome.allowed, false);
    assert.equal(outcome.decision, 'BLOCK');
    assert.equal(outcome.result, null);
    assert.equal(walletCalls, 0);
    assert.deepEqual(outcome.promptSummary.reasonCodes, [ReasonCodes.PROVIDER_BLOCKED]);
  });

  it('halts REVIEW payments before wallet execution and surfaces approvalId', async () => {
    let walletCalls = 0;
    const client = {
      preflight: async (): Promise<PreflightResult> =>
        makePreflight({
          requestId: 'req_review_1',
          decision: 'REVIEW',
          reasonCodes: [ReasonCodes.APPROVAL_REQUIRED],
          approvalId: 'appr_safe_77',
        }),
    };

    const outcome = await guardToolExecution(
      client,
      { ...BASE_INPUT, amountBaseUnits: '250000000' },
      async () => {
        walletCalls += 1;
        return { txHash: '0xshould_never_happen' };
      },
    );

    assert.equal(outcome.allowed, false);
    assert.equal(outcome.decision, 'REVIEW');
    assert.equal(walletCalls, 0);
    assert.equal(outcome.promptSummary.approvalId, 'appr_safe_77');
  });

  it('wraps an MCP tool handler and flags blocked calls with isError: true', async () => {
    let walletCalls = 0;
    const guard = createPaymentGuard({
      preflight: async (): Promise<PreflightResult> =>
        makePreflight({
          requestId: 'req_mcp_1',
          decision: 'BLOCK',
          reasonCodes: [ReasonCodes.PER_TX_LIMIT_EXCEEDED],
        }),
    });

    const mcpTool = guard.wrapMcpTool(
      (args: { amount: string }) => ({ ...BASE_INPUT, amountBaseUnits: args.amount }),
      async () => {
        walletCalls += 1;
        return { ok: true };
      },
    );

    const mcpRes = await mcpTool({ amount: '999999999999' });
    assert.equal(walletCalls, 0);
    assert.equal(mcpRes.isError, true);
    assert.equal(mcpRes.content[0].type, 'text');
    const parsed = JSON.parse(mcpRes.content[0].text) as Record<string, unknown>;
    assert.equal(parsed.status, 'BLOCK');
  });
});
