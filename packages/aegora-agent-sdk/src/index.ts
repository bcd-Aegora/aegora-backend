export { AegoraClient } from './client';
export type {
  AegoraClientOptions,
  ApprovalResult,
  PreflightResult,
  ReceiptResult,
  TransactionResult,
} from './client';
export { DEMO_DEFAULTS } from './defaults';
export { AegoraApiError } from './errors';
export type { ApiErrorBody } from './errors';
export { runGuardedPaymentIntent } from './guarded';
export type { GuardedPaymentResult } from './guarded';
export { newIdempotencyKey, shouldRotateKey } from './idempotency';
export { buildPreflightRequest } from './preflight';
export type {
  BuildResult,
  PreflightBody,
  PreflightInput,
} from './preflight';
export { safeForPrompt } from './prompt-safe';
export { ReasonCodes } from './reason-codes';
export type { Decision, ReasonCode } from './reason-codes';
export { createPaymentGuard, guardToolExecution } from './tool-guard';
export type { PaymentGuardOutcome, PreflightOnlyClient } from './tool-guard';
