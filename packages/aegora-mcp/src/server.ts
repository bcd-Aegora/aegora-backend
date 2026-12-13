import { createHash } from 'node:crypto';
import {
  AegoraApiError,
  buildPreflightRequest,
  safeForPrompt,
  type AegoraClient,
  type TransactionResult,
} from '@aegora/agent-sdk';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { McpConfig } from './config';

type ToolResult = {
  content: Array<{ type: 'text'; text: string }>;
  isError: boolean;
};

export type PaymentClient = Pick<
  AegoraClient,
  'preflight' | 'settle' | 'getApproval'
>;

function reply(body: Record<string, unknown>, isError = false): ToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(body) }], isError };
}

function failure(error: unknown, extra: Record<string, unknown> = {}) {
  const detail =
    error instanceof AegoraApiError
      ? { code: error.code, message: safeForPrompt(error.message) }
      : {
          code: 'UNAVAILABLE',
          message: 'Aegora did not answer. Nothing is confirmed as paid.',
        };
  return reply({ ...extra, ...detail }, true);
}

/** Only these reply fields are logged: never the key, a message or arguments. */
const LOGGED = [
  'paid',
  'decision',
  'status',
  'code',
  'paymentRequestId',
  'approvalId',
  'transactionId',
] as const;

async function logged(
  tool: string,
  log: (line: string) => void,
  work: () => Promise<ToolResult>,
): Promise<ToolResult> {
  const started = Date.now();
  const result = await work();
  const body = JSON.parse(result.content[0].text) as Record<string, unknown>;
  log(
    JSON.stringify({
      time: new Date(started).toISOString(),
      tool,
      ms: Date.now() - started,
      ...Object.fromEntries(LOGGED.map((key) => [key, body[key]])),
    }),
  );
  return result;
}

/** Only `SETTLED` means paid. */
function settlement(transaction: TransactionResult): ToolResult {
  const paid = transaction.status === 'SETTLED';
  return reply(
    {
      paid,
      status: transaction.status,
      paymentRequestId: transaction.paymentRequestId,
      transactionId: transaction.id,
      settlementReference: transaction.settlementReference,
      ...(paid
        ? {}
        : { message: 'Not confirmed as paid. Do not send another payment.' }),
    },
    !paid,
  );
}

export function createServer(
  config: McpConfig,
  client: PaymentClient,
  // stdout carries the protocol, so logs go to stderr.
  log: (line: string) => void = (line) => console.error(line),
): McpServer {
  const server = new McpServer({ name: 'aegora', version: '0.1.0' });

  server.registerTool(
    'request_payment',
    {
      title: 'Request a payment',
      description: `Ask Aegora to pay a provider in ${config.asset} on ${config.network} (testnet). Policy decides: ALLOW pays now, REVIEW waits for a person, BLOCK refuses. Never work around a REVIEW or BLOCK.`,
      inputSchema: {
        providerId: z.string().min(1).describe('Provider to pay'),
        amountBaseUnits: z
          .string()
          .regex(/^[1-9]\d*$/)
          .describe('Integer base units. USDC has 6 decimals: 50000 is 0.05.'),
        orderId: z
          .string()
          .min(1)
          .describe(
            'Your ID for this purchase. Reuse it when retrying, so it is paid once.',
          ),
        category: z.string().optional(),
        attempt: z
          .number()
          .int()
          .positive()
          .optional()
          .describe(
            'Raise only after an earlier attempt for this order was rejected, expired or failed.',
          ),
      },
    },
    async (args): Promise<ToolResult> =>
      logged('request_payment', log, async () => {
        // The same purchase gives the same key, so a repeated call cannot pay twice.
        const idempotencyKey = `mcp-${createHash('sha256')
          .update(
            JSON.stringify([
              config.agentId,
              config.network,
              config.asset,
              args.orderId,
              args.providerId,
              args.amountBaseUnits,
              args.category ?? '',
              args.attempt ?? 1,
            ]),
          )
          .digest('hex')
          .slice(0, 40)}`;
        const built = buildPreflightRequest({
          agentId: config.agentId,
          network: config.network,
          asset: config.asset,
          providerId: args.providerId,
          amountBaseUnits: args.amountBaseUnits,
          orderId: args.orderId,
          category: args.category,
          idempotencyKey,
        });
        if (!built.ok) {
          return reply({ code: 'INVALID_INPUT', errors: built.errors }, true);
        }

        let preflight;
        try {
          preflight = await client.preflight(built.body);
        } catch (error) {
          return failure(error);
        }
        if (preflight.decision !== 'ALLOW') {
          const review = preflight.decision === 'REVIEW';
          return reply(
            {
              paid: false,
              decision: preflight.decision,
              reasonCodes: preflight.reasonCodes,
              paymentRequestId: preflight.requestId,
              approvalId: preflight.approvalId,
              message: review
                ? 'Waiting for a person to approve. Use check_approval, then complete_payment.'
                : 'Blocked by policy. Do not retry.',
            },
            !review,
          );
        }
        try {
          return settlement(await client.settle(preflight.requestId));
        } catch (error) {
          return failure(error, {
            paid: false,
            decision: 'ALLOW',
            paymentRequestId: preflight.requestId,
            next: 'Retry with complete_payment and this paymentRequestId.',
          });
        }
      }),
  );

  server.registerTool(
    'check_approval',
    {
      title: 'Check an approval',
      description:
        'See whether a person has approved a payment that needed review. Read-only.',
      inputSchema: { approvalId: z.string().min(1) },
    },
    async ({ approvalId }): Promise<ToolResult> =>
      logged('check_approval', log, async () => {
        try {
          const approval = await client.getApproval(approvalId);
          return reply({
            approvalId: approval.id,
            status: approval.status,
            paymentRequestId: approval.paymentRequestId,
            amountBaseUnits: approval.amountBaseUnits,
            asset: approval.asset,
            providerId: approval.providerId,
            expiresAt: approval.expiresAt,
          });
        } catch (error) {
          return failure(error);
        }
      }),
  );

  server.registerTool(
    'complete_payment',
    {
      title: 'Complete a payment',
      description:
        'Pay a request that was allowed or has since been approved. Aegora refuses anything else.',
      inputSchema: { paymentRequestId: z.string().min(1) },
    },
    async ({ paymentRequestId }): Promise<ToolResult> =>
      logged('complete_payment', log, async () => {
        try {
          return settlement(await client.settle(paymentRequestId));
        } catch (error) {
          return failure(error, { paid: false, paymentRequestId });
        }
      }),
  );

  return server;
}
