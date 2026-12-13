import type { PaymentPort } from '../ports/payment.port';
import { RoutedPaymentAdapter } from './routed-payment.adapter';

const port = (name: string, reconciles = true): PaymentPort => ({
  execute: () =>
    Promise.resolve({
      outcome: 'SETTLED',
      settlementReference: name,
      failureDetail: null,
    }),
  ...(reconciles
    ? {
        findOutcome: () =>
          Promise.resolve({
            outcome: 'SETTLED',
            settlementReference: name,
            failureDetail: null,
          }),
      }
    : {}),
});
const router = new RoutedPaymentAdapter(
  (_w, id) => Promise.resolve(id === 'url'),
  port('url'),
  port('other', false),
);
const q = (providerId: string) => ({
  workspaceId: 'ws',
  providerId,
  paymentRequestId: 'p',
  agentId: 'a',
  amountBaseUnits: '1',
});

it('routes by service and reconciles only paths with a record', async () => {
  expect((await router.execute(q('url') as never)).settlementReference).toBe(
    'url',
  );
  expect((await router.execute(q('x') as never)).settlementReference).toBe(
    'other',
  );
  expect(await router.canReconcile(q('url'))).toBe(true);
  expect(await router.canReconcile(q('x'))).toBe(false);
});
