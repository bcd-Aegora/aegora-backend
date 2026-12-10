import type { AegoraClient, PreflightResult } from './client';
import { buildPreflightRequest, type PreflightInput } from './preflight';
import { safeForPrompt } from './prompt-safe';

export type PaymentGuardOutcome<TResult> =
  | {
      allowed: true;
      decision: 'ALLOW';
      preflight: PreflightResult;
      result: TResult;
      /** Prompt-safe summary suitable for returning to an LLM tool caller. */
      promptSummary: Record<string, unknown>;
    }
  | {
      allowed: false;
      decision: 'REVIEW' | 'BLOCK';
      preflight: PreflightResult;
      result: null;
      /** Prompt-safe summary suitable for returning to an LLM tool caller. */
      promptSummary: Record<string, unknown>;
    };

export type PreflightOnlyClient = Pick<AegoraClient, 'preflight'>;

/**
 * Drop-in governance guard for any existing AI agent wallet or payment tool
 * (Coinbase AgentKit, Crossmint, Privy, Circle Programmable Wallets, MCP tools,
 * Vercel AI SDK, LangChain).
 *
 * Runs deterministic Aegora preflight BEFORE the underlying wallet callback is ever
 * invoked. On `REVIEW` or `BLOCK`, the wallet callback is NEVER called, even if the
 * LLM was prompt-injected.
 */
export async function guardToolExecution<TResult>(
  client: PreflightOnlyClient,
  input: PreflightInput,
  executeWallet: (preflight: PreflightResult) => Promise<TResult>,
): Promise<PaymentGuardOutcome<TResult>> {
  const built = buildPreflightRequest(input);
  if (!built.ok) {
    const message = Object.values(built.errors).join('; ');
    throw new Error(`Invalid payment intent: ${message}`);
  }

  const preflight = await client.preflight(built.body);
  if (preflight.decision !== 'ALLOW') {
    return {
      allowed: false,
      decision: preflight.decision,
      preflight,
      result: null,
      promptSummary: safeForPrompt({
        status: preflight.decision,
        requestId: preflight.requestId,
        reasonCodes: preflight.reasonCodes,
        approvalId: preflight.approvalId ?? null,
        message:
          preflight.decision === 'REVIEW'
            ? 'Payment paused for human approval. Do not retry automatically.'
            : 'Payment blocked by Aegora financial governance policy. Do not retry.',
      }) as Record<string, unknown>,
    };
  }

  const result = await executeWallet(preflight);
  return {
    allowed: true,
    decision: 'ALLOW',
    preflight,
    result,
    promptSummary: safeForPrompt({
      status: 'ALLOW',
      requestId: preflight.requestId,
      policyVersion: preflight.policyVersion,
      result,
    }) as Record<string, unknown>,
  };
}

/**
 * Reusable payment guard factory bound to one `AegoraClient`.
 */
export function createPaymentGuard(client: PreflightOnlyClient) {
  return {
    guard<TResult>(
      input: PreflightInput,
      executeWallet: (preflight: PreflightResult) => Promise<TResult>,
    ): Promise<PaymentGuardOutcome<TResult>> {
      return guardToolExecution(client, input, executeWallet);
    },

    /**
     * Wraps an MCP (Model Context Protocol) tool handler so payment intents
     * return MCP-standard `{ content: [{ type: 'text', text }], isError }`.
     */
    wrapMcpTool<TArgs, TResult>(
      toPreflightInput: (args: TArgs) => PreflightInput,
      executeWallet: (args: TArgs, preflight: PreflightResult) => Promise<TResult>,
    ) {
      return async (args: TArgs): Promise<{
        content: Array<{ type: 'text'; text: string }>;
        isError: boolean;
      }> => {
        const outcome = await guardToolExecution(
          client,
          toPreflightInput(args),
          (preflight) => executeWallet(args, preflight),
        );
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(outcome.promptSummary),
            },
          ],
          isError: !outcome.allowed,
        };
      };
    },
  };
}
