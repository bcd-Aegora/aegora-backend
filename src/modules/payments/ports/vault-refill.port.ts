export const VAULT_REFILL_PORT = Symbol('VAULT_REFILL_PORT');

/** Asks for the agent's vault to be topped up after a settled payment. */
export type VaultRefillPort = {
  request(input: { workspaceId: string; agentId: string }): Promise<void>;
};
