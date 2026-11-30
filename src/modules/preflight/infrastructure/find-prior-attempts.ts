import type { Prisma } from '../../../generated/prisma/client';
import {
  REPEAT_WINDOW_MS,
  repeatMatch,
  type PriorAttempt,
  type RepeatIdentity,
} from '../domain/repeat-request';

export type StoredAttempt = PriorAttempt & { paymentRequestId: string };

/** Earlier persisted requests for the same purchase by this agent. */
export async function findPriorAttempts(
  client: Prisma.TransactionClient,
  lookup: RepeatIdentity & { workspaceId: string; agentId: string },
  now: Date,
): Promise<StoredAttempt[]> {
  return loadAttempts(client, {
    workspaceId: lookup.workspaceId,
    agentId: lookup.agentId,
    ...repeatMatch(lookup),
    // Without an order ID nothing older than the window can block a repeat.
    ...(lookup.orderId
      ? {}
      : { createdAt: { gte: new Date(now.getTime() - REPEAT_WINDOW_MS) } }),
  });
}

/** Persisted requests among the given IDs, with what happened to each. */
export function findAttemptsById(
  client: Prisma.TransactionClient,
  paymentRequestIds: string[],
): Promise<StoredAttempt[]> {
  return loadAttempts(client, { id: { in: paymentRequestIds } });
}

async function loadAttempts(
  client: Prisma.TransactionClient,
  where: Prisma.PaymentRequestWhereInput,
): Promise<StoredAttempt[]> {
  const rows = await client.paymentRequest.findMany({
    where,
    include: { decision: true, approval: true, transaction: true },
  });

  return rows.flatMap((row) =>
    row.decision
      ? [
          {
            paymentRequestId: row.id,
            decision: row.decision.decision,
            policyVersion: row.decision.policyVersion,
            evaluatedAt: row.decision.evaluatedAt,
            approval: row.approval,
            transactionStatus: row.transaction?.status ?? null,
          },
        ]
      : [],
  );
}
