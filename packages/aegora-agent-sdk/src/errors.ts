export type ApiErrorBody = {
  error: {
    code: string;
    message: string;
    correlationId: string;
  };
};

/** Typed HTTP/API failure from the Aegora control plane. */
export class AegoraApiError extends Error {
  readonly code: string;
  readonly correlationId: string;
  readonly status: number;

  constructor(status: number, body: ApiErrorBody['error']) {
    super(body.message);
    this.name = 'AegoraApiError';
    this.status = status;
    this.code = body.code;
    this.correlationId = body.correlationId;
  }
}
