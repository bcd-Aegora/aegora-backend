export const BACKFILL_SOURCE = Symbol('BACKFILL_SOURCE');

export type LifecycleStatus = 'ACTIVE' | 'PAUSED' | 'REVOKED';

/** What exists in Postgres and may need to reach the V2 Registry. */
export type BackfillSource = {
  agents(
    workspaceId?: string,
  ): Promise<
    Array<{ id: string; workspaceId: string; status: LifecycleStatus }>
  >;
  /** The ACTIVE policy (highest version) per agent. */
  activePolicies(
    workspaceId?: string,
  ): Promise<Array<{ id: string; agentId: string; workspaceId: string }>>;
  services(workspaceId?: string): Promise<
    Array<{
      id: string;
      workspaceId: string;
      /** Settlement / Registry provider key. */
      externalKey: string;
      status: LifecycleStatus;
    }>
  >;
};
