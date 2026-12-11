import type { WebhookEventType } from '../dto/webhook.dto';

export const WEBHOOK_DISPATCHER = Symbol('WEBHOOK_DISPATCHER');

export interface WebhookDispatcher {
  dispatchEvent(
    workspaceId: string,
    event: WebhookEventType,
    payload: Record<string, unknown>,
  ): Promise<void>;
}
