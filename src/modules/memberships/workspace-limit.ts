/** How many workspaces one person may own. Overridden by env WORKSPACE_LIMIT_PER_OWNER. */
export const DEFAULT_WORKSPACE_LIMIT_PER_OWNER = 10;

export const WORKSPACE_LIMIT_PER_OWNER = Symbol('WORKSPACE_LIMIT_PER_OWNER');

/** Env is validated as 1-9999 by validateEnv; anything else falls back to the default. */
export function parseWorkspaceLimit(raw: string | undefined): number {
  const value = Number(raw);
  return Number.isInteger(value) && value >= 1 && value <= 9999
    ? value
    : DEFAULT_WORKSPACE_LIMIT_PER_OWNER;
}

export function workspaceLimitMessage(owned: number): string {
  const noun = owned === 1 ? 'workspace' : 'workspaces';
  return `You own ${owned} ${noun}, the most allowed. Contact support to raise the limit.`;
}
