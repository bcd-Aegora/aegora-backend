export const REGISTRY_READINESS_PORT = Symbol('REGISTRY_READINESS_PORT');

export type RegistryReadinessResult =
  | { state: 'READY' }
  | { state: 'PENDING'; detail: string }
  | { state: 'FAILED'; detail: string };

/**
 * Whether the on-chain Registry already holds the agent, policy version and
 * provider a payment needs (ADR-0017 §7). Settlement checks it before any
 * chain write, so a lagging chain gives a clear, retryable error.
 */
export type RegistryReadinessPort = {
  check(input: {
    workspaceId: string;
    agentId: string;
    providerKey: string;
    policyVersion: number;
  }): Promise<RegistryReadinessResult>;
};
