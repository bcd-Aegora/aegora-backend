import { createHash } from 'node:crypto';
import {
  decodePaymentRequiredHeader,
  decodePaymentResponseHeader,
} from '@x402/core/http';
import type { GuardedResponse } from '../../../infrastructure/http/guarded-get';
import type { ProvidersService } from '../../providers/providers.service';
import { classifyAttempt, selectRequirement } from '../domain/x402-service';
import type {
  PaymentExecuteInput,
  PaymentExecuteResult,
  PaymentOutcomeQuery,
  PaymentPort,
} from '../ports/payment.port';
import type { PaymentAuthorizationPort } from '../ports/payment-authorization.port';
import type { X402AttemptRepository } from '../ports/x402-attempt.repository';
import type {
  AuthorizationStateReader,
  PaidServiceClient,
  PaymentSigner,
} from '../ports/x402-service.ports';

const failed = (failureDetail: string): PaymentExecuteResult => ({
  outcome: 'FAILED',
  settlementReference: null,
  failureDetail,
});
const unknown = (
  failureDetail: string,
  ref: string | null = null,
): PaymentExecuteResult => ({
  outcome: 'UNKNOWN',
  settlementReference: ref,
  failureDetail,
});

export class X402ServicePaymentAdapter implements PaymentPort {
  constructor(
    private readonly authorizations: PaymentAuthorizationPort,
    private readonly providers: ProvidersService,
    private readonly attempts: X402AttemptRepository,
    private readonly client: PaidServiceClient,
    private readonly signer: PaymentSigner,
    private readonly reader: AuthorizationStateReader,
    private readonly wait = { attempts: 15, delayMs: 2000 },
  ) {}

  async execute(input: PaymentExecuteInput): Promise<PaymentExecuteResult> {
    await this.authorizations.assertReadyForSettlement(
      input.authorizationId,
      {
        paymentRequestId: input.paymentRequestId,
        workspaceId: input.workspaceId,
        agentId: input.agentId,
        amountBaseUnits: input.amountBaseUnits,
        asset: input.asset,
        network: input.network,
        providerId: input.providerId,
      },
      input.now ?? new Date(),
    );
    const found = await this.providers.findUrlService(
      input.workspaceId,
      input.providerId,
    );
    if (!found?.providerActive || found.service.status !== 'ACTIVE') {
      return failed('Service is not active');
    }
    const url = found.service.endpointUrl!;

    // Nothing is signed until this block succeeds, so errors here are FAILED.
    let signed: Awaited<ReturnType<PaymentSigner['sign']>>;
    try {
      const first = await this.client.get(url);
      const header = first.headers['payment-required'];
      if (first.status !== 402 || !header) {
        return failed(`Service did not ask for payment (HTTP ${first.status})`);
      }
      const required = decodePaymentRequiredHeader(header);
      const choice = selectRequirement(required, {
        payTo: found.service.payTo,
        maxPrice: found.service.maxPriceBaseUnits!,
        amount: input.amountBaseUnits,
      });
      if ('reason' in choice) return failed(choice.reason);
      signed = await this.signer.sign({
        ...required,
        accepts: [choice.requirement],
      });
      const claimed = await this.attempts.claim({
        paymentRequestId: input.paymentRequestId,
        payerAddress: signed.payerAddress,
        nonce: signed.nonce,
        validBefore: signed.validBefore,
      });
      if (!claimed)
        return unknown('Another attempt holds this payment request');
    } catch (error) {
      return failed(`Nothing was sent: ${message(error)}`);
    }

    // The signature leaves here. From now on only the chain can say FAILED.
    const reference = `x402-nonce:${signed.nonce}`;
    let tx: string | null = null;
    let detail = 'Transfer not yet visible on chain';
    try {
      const paid = await this.client.get(url, {
        'PAYMENT-SIGNATURE': signed.header,
      });
      tx = settlementTx(paid);
      await this.attempts.saveDelivery(
        input.paymentRequestId,
        delivery(paid, tx),
      );
    } catch (error) {
      detail = `Delivery not received: ${message(error)}`;
    }
    for (let i = 0; i < this.wait.attempts; i += 1) {
      const outcome = await this.check(
        signed.payerAddress,
        signed.nonce,
        signed.validBefore,
      );
      if (outcome !== 'UNKNOWN') {
        return {
          outcome,
          settlementReference: tx ? `x402:${tx}` : reference,
          failureDetail:
            outcome === 'FAILED' ? 'Payment window expired unused' : null,
        };
      }
      await new Promise((resolve) => setTimeout(resolve, this.wait.delayMs));
    }
    return unknown(detail, tx ? `x402:${tx}` : reference);
  }

  async findOutcome(query: PaymentOutcomeQuery): Promise<PaymentExecuteResult> {
    let row = await this.attempts.find(query.paymentRequestId);
    if (!row) {
      // Settle may be about to send. Closing the attempt makes FAILED safe.
      if (await this.attempts.close(query.paymentRequestId)) {
        return failed('Nothing was sent');
      }
      row = await this.attempts.find(query.paymentRequestId);
    }
    if (!row?.nonce || !row.payerAddress || !row.validBefore)
      return failed('Nothing was sent');
    const outcome = await this.check(
      row.payerAddress,
      row.nonce,
      row.validBefore,
    );
    const ref = row.settlementTx
      ? `x402:${row.settlementTx}`
      : `x402-nonce:${row.nonce}`;
    if (outcome === 'UNKNOWN')
      return unknown('Transfer not yet visible on chain', ref);
    return {
      outcome,
      settlementReference: ref,
      failureDetail:
        outcome === 'FAILED' ? 'Payment window expired unused' : null,
    };
  }

  private async check(payer: string, nonce: string, validBefore: Date) {
    try {
      return classifyAttempt(await this.reader.read(payer, nonce), validBefore);
    } catch {
      return 'UNKNOWN' as const;
    }
  }
}

function settlementTx(response: GuardedResponse): string | null {
  const header = response.headers['payment-response'];
  if (!header) return null;
  try {
    const tx = decodePaymentResponseHeader(header).transaction;
    return /^0x[0-9a-fA-F]{64}$/.test(tx) ? tx : null;
  } catch {
    return null;
  }
}

function delivery(response: GuardedResponse, tx: string | null) {
  const contentType = response.headers['content-type'] ?? null;
  // Postgres text cannot hold a NUL byte, and real text has none.
  const textual =
    !response.body.includes(0) &&
    (!contentType ||
      /^(text\/|application\/(json|[\w.-]+\+json))/i.test(contentType));
  const deliveryError = response.truncated
    ? 'Response is larger than 256 KB'
    : !textual
      ? 'Response is not text or JSON'
      : response.status >= 300
        ? `Service answered HTTP ${response.status}`
        : null;
  return {
    httpStatus: response.status,
    contentType,
    responseBody:
      response.truncated || !textual ? null : response.body.toString('utf8'),
    responseHash: createHash('sha256').update(response.body).digest('hex'),
    deliveryError,
    settlementTx: tx,
  };
}

function message(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.replace(/0x[a-fA-F0-9]{64}/g, '0x[redacted]');
}
