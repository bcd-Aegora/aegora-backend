export const REGISTRY_WRITE_LOCK = Symbol('REGISTRY_WRITE_LOCK');

export type RegistryWriteLock = {
  runExclusive<T>(agentId: string, operation: () => Promise<T>): Promise<T>;
};
