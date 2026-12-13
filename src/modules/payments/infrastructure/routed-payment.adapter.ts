import type {
  PaymentExecuteInput,
  PaymentPort,
  RoutedOutcomeQuery,
} from '../ports/payment.port';

/** Sends URL services to their own path; everything else behaves as before. */
export class RoutedPaymentAdapter implements PaymentPort {
  constructor(
    private readonly isUrlService: (
      workspaceId: string,
      providerId: string,
    ) => Promise<boolean>,
    private readonly urlPath: PaymentPort,
    private readonly fallback: PaymentPort,
  ) {}

  private async pick(q: { workspaceId: string; providerId: string }) {
    return (await this.isUrlService(q.workspaceId, q.providerId))
      ? this.urlPath
      : this.fallback;
  }
  async execute(input: PaymentExecuteInput) {
    return (await this.pick(input)).execute(input);
  }
  async canReconcile(query: RoutedOutcomeQuery) {
    return !!(await this.pick(query)).findOutcome;
  }
  async findOutcome(query: RoutedOutcomeQuery) {
    return (await this.pick(query)).findOutcome!(query);
  }
}
