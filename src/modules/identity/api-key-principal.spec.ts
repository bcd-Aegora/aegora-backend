import { ErrorCodes } from '../../app/errors/error-codes';
import {
  apiKeyIdFromSubject,
  apiKeyMayActForAgent,
  apiKeySubject,
  assertApiKeyCan,
  isApiKeySubject,
  normalizeApiKeyScopes,
  type ApiKeyGrant,
} from './api-key-principal';
import { WorkspacePermissions } from './workspace-permissions';

const WORKSPACE = 'ws_1';

const activeGrant: ApiKeyGrant = {
  workspaceId: WORKSPACE,
  scopes: [
    WorkspacePermissions.PREFLIGHT_RUN,
    WorkspacePermissions.PAYMENTS_EXECUTE,
  ],
  revokedAt: null,
};

function thrownBy(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to throw');
}

describe('API key subjects', () => {
  it('round-trips a key id through the apikey: subject', () => {
    const subject = apiKeySubject('key_42');

    expect(subject).toBe('apikey:key_42');
    expect(isApiKeySubject(subject)).toBe(true);
    expect(apiKeyIdFromSubject(subject)).toBe('key_42');
  });

  it('treats an identity subject as a human, not a key', () => {
    expect(isApiKeySubject('auth0|user-1')).toBe(false);
    expect(apiKeyIdFromSubject('auth0|user-1')).toBeNull();
  });
});

describe('normalizeApiKeyScopes', () => {
  it('collapses duplicate scopes', () => {
    expect(
      normalizeApiKeyScopes([
        WorkspacePermissions.PREFLIGHT_RUN,
        WorkspacePermissions.PREFLIGHT_RUN,
      ]),
    ).toEqual([WorkspacePermissions.PREFLIGHT_RUN]);
  });

  it('requires at least one scope', () => {
    expect(thrownBy(() => normalizeApiKeyScopes([]))).toMatchObject({
      code: ErrorCodes.VALIDATION_ERROR,
      httpStatus: 400,
    });
  });

  it.each([
    WorkspacePermissions.APPROVALS_DECIDE,
    WorkspacePermissions.MEMBERS_READ,
    WorkspacePermissions.MEMBERS_WRITE,
    WorkspacePermissions.PROVIDERS_WRITE,
    WorkspacePermissions.POLICIES_WRITE,
    WorkspacePermissions.AGENTS_WRITE,
    WorkspacePermissions.AGENTS_LIFECYCLE,
  ])('refuses to grant %s to a key', (permission) => {
    expect(
      thrownBy(() =>
        normalizeApiKeyScopes([WorkspacePermissions.PREFLIGHT_RUN, permission]),
      ),
    ).toMatchObject({ code: ErrorCodes.VALIDATION_ERROR, httpStatus: 400 });
  });
});

describe('assertApiKeyCan', () => {
  it('allows a granted scope in the key workspace', () => {
    expect(() =>
      assertApiKeyCan(
        activeGrant,
        WORKSPACE,
        WorkspacePermissions.PREFLIGHT_RUN,
      ),
    ).not.toThrow();
  });

  it('denies a permission the key was not granted', () => {
    expect(
      thrownBy(() =>
        assertApiKeyCan(
          activeGrant,
          WORKSPACE,
          WorkspacePermissions.PAYMENTS_READ,
        ),
      ),
    ).toMatchObject({
      code: ErrorCodes.WORKSPACE_ROLE_DENIED,
      httpStatus: 403,
    });
  });

  it('denies a non-grantable permission even if it sits in the scopes column', () => {
    const tampered: ApiKeyGrant = {
      ...activeGrant,
      scopes: [WorkspacePermissions.APPROVALS_DECIDE],
    };

    expect(
      thrownBy(() =>
        assertApiKeyCan(
          tampered,
          WORKSPACE,
          WorkspacePermissions.APPROVALS_DECIDE,
        ),
      ),
    ).toMatchObject({
      code: ErrorCodes.WORKSPACE_ROLE_DENIED,
      httpStatus: 403,
    });
  });

  it('denies a key used in another workspace, even with the scope', () => {
    expect(
      thrownBy(() =>
        assertApiKeyCan(
          activeGrant,
          'ws_2',
          WorkspacePermissions.PREFLIGHT_RUN,
        ),
      ),
    ).toMatchObject({
      code: ErrorCodes.WORKSPACE_ACCESS_DENIED,
      httpStatus: 403,
    });
  });

  it('denies a revoked key', () => {
    const revoked: ApiKeyGrant = { ...activeGrant, revokedAt: new Date() };

    expect(
      thrownBy(() =>
        assertApiKeyCan(revoked, WORKSPACE, WorkspacePermissions.PREFLIGHT_RUN),
      ),
    ).toMatchObject({
      code: ErrorCodes.WORKSPACE_ACCESS_DENIED,
      httpStatus: 403,
    });
  });

  it('denies an unknown key (no row found)', () => {
    expect(
      thrownBy(() =>
        assertApiKeyCan(null, WORKSPACE, WorkspacePermissions.PREFLIGHT_RUN),
      ),
    ).toMatchObject({
      code: ErrorCodes.WORKSPACE_ACCESS_DENIED,
      httpStatus: 403,
    });
  });
});

describe('apiKeyMayActForAgent', () => {
  it('places no restriction on an unbound key or a human caller', () => {
    expect(apiKeyMayActForAgent(null, 'agent_a')).toBe(true);
    expect(apiKeyMayActForAgent(undefined, 'agent_a')).toBe(true);
  });

  it('allows the bound agent only', () => {
    expect(apiKeyMayActForAgent('agent_a', 'agent_a')).toBe(true);
    expect(apiKeyMayActForAgent('agent_a', 'agent_b')).toBe(false);
  });

  it('fails closed when the request names no agent', () => {
    expect(apiKeyMayActForAgent('agent_a', null)).toBe(false);
  });
});
