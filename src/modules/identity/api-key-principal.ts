import { AppError } from '../../app/errors/app-error';
import { ErrorCodes } from '../../app/errors/error-codes';
import {
  WorkspacePermissions,
  type WorkspacePermission,
} from './workspace-permissions';

/**
 * An API key authenticates as its own principal, `apikey:<id>`, not as the user
 * who created it. The guard refuses identity tokens with this prefix, so a key
 * subject can only come from a verified key.
 */
export const API_KEY_SUBJECT_PREFIX = 'apikey:';

/**
 * Permissions a machine key may hold. Human-only permissions (approvals:decide,
 * members:*) and configuration writes (providers:write, policies:write,
 * agents:write, agents:lifecycle) are never grantable, so a key cannot approve
 * its own payments or change who can act in the workspace.
 */
export const API_KEY_GRANTABLE_PERMISSIONS = [
  WorkspacePermissions.PREFLIGHT_RUN,
  WorkspacePermissions.PAYMENTS_EXECUTE,
  WorkspacePermissions.PAYMENTS_READ,
  WorkspacePermissions.AGENTS_READ,
  WorkspacePermissions.POLICIES_READ,
  WorkspacePermissions.APPROVALS_READ,
] as const satisfies readonly WorkspacePermission[];

/** What a key row must say for a request to be allowed. */
export type ApiKeyGrant = {
  workspaceId: string;
  scopes: readonly string[];
  revokedAt: Date | null;
};

export function apiKeySubject(keyId: string): string {
  return `${API_KEY_SUBJECT_PREFIX}${keyId}`;
}

export function isApiKeySubject(subject: string): boolean {
  return subject.startsWith(API_KEY_SUBJECT_PREFIX);
}

/** The key id behind an API key subject, or null for a human subject. */
export function apiKeyIdFromSubject(subject: string): string | null {
  return isApiKeySubject(subject)
    ? subject.slice(API_KEY_SUBJECT_PREFIX.length)
    : null;
}

export function isGrantableApiKeyScope(
  value: string,
): value is WorkspacePermission {
  return (API_KEY_GRANTABLE_PERMISSIONS as readonly string[]).includes(value);
}

/**
 * Validates requested scopes at creation: at least one, each grantable, no
 * duplicates. Duplicates are collapsed rather than rejected.
 */
export function normalizeApiKeyScopes(
  scopes: readonly string[],
): WorkspacePermission[] {
  const unique = [...new Set(scopes)];
  if (unique.length === 0) {
    throw new AppError(
      ErrorCodes.VALIDATION_ERROR,
      'API key needs at least one scope',
      400,
    );
  }

  const refused = unique.filter((scope) => !isGrantableApiKeyScope(scope));
  if (refused.length > 0) {
    throw new AppError(
      ErrorCodes.VALIDATION_ERROR,
      `API keys cannot be granted: ${refused.join(', ')}`,
      400,
    );
  }

  return unique as WorkspacePermission[];
}

/**
 * A key works only in the workspace it was issued for, and only while active.
 * Revocation is read from the database on every request, so it takes effect at
 * once.
 */
export function assertApiKeyBound(
  grant: ApiKeyGrant | null,
  workspaceId: string,
): void {
  if (!grant || grant.revokedAt !== null || grant.workspaceId !== workspaceId) {
    throw new AppError(
      ErrorCodes.WORKSPACE_ACCESS_DENIED,
      'API key is not valid for this workspace',
      403,
    );
  }
}

/**
 * A key may exercise a permission only if the permission is in its scopes and
 * still grantable. The second check stops a manual database edit from
 * escalating a key past the grantable list.
 */
export function assertApiKeyCan(
  grant: ApiKeyGrant | null,
  workspaceId: string,
  permission: WorkspacePermission,
): void {
  assertApiKeyBound(grant, workspaceId);
  const granted =
    isGrantableApiKeyScope(permission) &&
    grant?.scopes.includes(permission) === true;
  if (!granted) {
    throw new AppError(
      ErrorCodes.WORKSPACE_ROLE_DENIED,
      `API key is not granted ${permission}`,
      403,
    );
  }
}

/**
 * A key bound to an agent may act only for that agent. An unbound key (null)
 * has no agent restriction.
 */
export function apiKeyMayActForAgent(
  boundAgentId: string | null | undefined,
  agentId: string | null,
): boolean {
  if (!boundAgentId) {
    return true;
  }
  return agentId === boundAgentId;
}
