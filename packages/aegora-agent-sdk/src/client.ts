import { AegoraApiError, type ApiErrorBody } from './errors';
import type { Decision, ReasonCode } from './reason-codes';
import type { PreflightBody } from './preflight';

export type AegoraClientOptions = {
  baseUrl: string;
  token: string;
  workspaceId: string;
  timeoutMs?: number;
  /** Optional correlation id sent as x-request-id. */
  correlationId?: string;
};

export type PreflightResult = {
  requestId: string;
  decisionId: string;
  decision: Decision;
  reasonCodes: ReasonCode[];
  policyId: string;
  policyVersion: number;
  policyHash: string;
  approvalId: string | null;
  evaluatedAt: string;
  correlationId: string | null;
};

export type TransactionResult = {
  id: string;
  status: string;
  paymentRequestId: string;
  settlementReference: string | null;
  amountBaseUnits: string;
  asset: string;
  network: string;
};

export type ApprovalResult = {
  id: string;
  paymentRequestId: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';
  amountBaseUnits: string;
  asset: string;
  network: string;
  providerId: string;
  expiresAt: string;
};

export type ReceiptResult = {
  id: string;
  paymentRequestId: string;
  receiptHash: string;
  anchorStatus: string;
  anchorReference: string | null;
};

/**
 * Thin fetch client for Aegora `/v1`. Does not implement policy — backend is authoritative.
 * Never pass signing keys into this client; settlement signing stays server-side.
 */
export class AegoraClient {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly workspaceId: string;
  private readonly timeoutMs: number;
  private readonly correlationId?: string;

  constructor(options: AegoraClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, '');
    this.token = options.token;
    this.workspaceId = options.workspaceId;
    this.timeoutMs = options.timeoutMs ?? 15_000;
    this.correlationId = options.correlationId;
  }

  async preflight(body: PreflightBody): Promise<PreflightResult> {
    return this.request('POST', '/v1/preflight', body);
  }

  async settle(paymentRequestId: string): Promise<TransactionResult> {
    return this.request('POST', '/v1/payments/settle', { paymentRequestId });
  }

  async getApproval(approvalId: string): Promise<ApprovalResult> {
    return this.request(
      'GET',
      `/v1/approvals/${encodeURIComponent(approvalId)}`,
    );
  }

  async getReceiptByPaymentRequest(
    paymentRequestId: string,
  ): Promise<ReceiptResult> {
    return this.request(
      'GET',
      `/v1/receipts/by-payment-request/${encodeURIComponent(paymentRequestId)}`,
    );
  }

  async getAuditTimeline(paymentRequestId: string): Promise<unknown> {
    return this.request(
      'GET',
      `/v1/audit/timeline/${encodeURIComponent(paymentRequestId)}`,
    );
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${this.token}`,
        'X-Workspace-Id': this.workspaceId,
        Accept: 'application/json',
      };
      if (this.correlationId) {
        headers['x-request-id'] = this.correlationId;
      }
      if (body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      const response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
      const text = await response.text();
      const parsed = text ? (JSON.parse(text) as unknown) : null;
      if (!response.ok) {
        const err = (parsed as ApiErrorBody | null)?.error;
        if (err?.code && err.message && err.correlationId) {
          throw new AegoraApiError(response.status, err);
        }
        throw new AegoraApiError(response.status, {
          code: 'HTTP_ERROR',
          message: text || response.statusText,
          correlationId: this.correlationId ?? 'unknown',
        });
      }
      return parsed as T;
    } finally {
      clearTimeout(timer);
    }
  }
}
