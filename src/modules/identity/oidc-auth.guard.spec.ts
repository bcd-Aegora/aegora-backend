import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ErrorCodes } from '../../app/errors/error-codes';
import { ALLOW_API_KEYS_KEY } from './allow-api-keys.decorator';
import { OidcAuthGuard } from './oidc-auth.guard';
import { IS_PUBLIC_KEY } from './public.decorator';

describe('OidcAuthGuard', () => {
  const getAllAndOverride = jest.fn();
  const verify = jest.fn();
  const reflector = {
    getAllAndOverride,
  } as unknown as Reflector;
  const guard = new OidcAuthGuard(reflector, { verify });

  beforeEach(() => {
    getAllAndOverride.mockReset();
    verify.mockReset();
  });

  it('allows a route marked public without a token', async () => {
    getAllAndOverride.mockReturnValue(true);
    const request = { headers: {} };

    await expect(guard.canActivate(httpContext(request))).resolves.toBe(true);
    expect(getAllAndOverride).toHaveBeenCalledWith(IS_PUBLIC_KEY, [
      'handler',
      'class',
    ]);
    expect(verify).not.toHaveBeenCalled();
  });

  it('rejects a protected route that has no bearer token', async () => {
    getAllAndOverride.mockReturnValue(false);

    await expect(
      guard.canActivate(httpContext({ headers: {} })),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects a protected route when verification fails', async () => {
    getAllAndOverride.mockReturnValue(false);
    verify.mockRejectedValue(new Error('bad signature'));

    await expect(
      guard.canActivate(
        httpContext({ headers: { authorization: 'Bearer secret-token' } }),
      ),
    ).rejects.toThrow('Invalid bearer token');
  });

  it('attaches the verified claims and does not return the token', async () => {
    getAllAndOverride.mockReturnValue(false);
    verify.mockResolvedValue({
      subject: 'user-1',
      workspaceId: 'workspace-1',
    });
    const request: {
      headers: { authorization: string };
      user?: { subject: string };
    } = { headers: { authorization: 'Bearer secret-token' } };

    await expect(guard.canActivate(httpContext(request))).resolves.toBe(true);
    expect(request.user).toEqual({
      subject: 'user-1',
      workspaceId: 'workspace-1',
    });
    expect(JSON.stringify(request.user)).not.toContain('secret-token');
  });

  it('records a user token as the auth method', async () => {
    getAllAndOverride.mockReturnValue(false);
    verify.mockResolvedValue({ subject: 'user-1' });
    const request: Record<string, unknown> = {
      headers: { authorization: 'Bearer user-token' },
    };

    await guard.canActivate(httpContext(request));

    expect(request.authMethod).toBe('user_token');
    expect(request.bearerToken).toBe('user-token');
  });

  it('records an API key as the auth method, not a user token', async () => {
    getAllAndOverride.mockImplementation(
      (metadataKey: string) => metadataKey === ALLOW_API_KEYS_KEY,
    );
    const apiKeyVerify = jest.fn().mockResolvedValue({ subject: 'creator-1' });
    const keyGuard = new OidcAuthGuard(
      reflector,
      { verify },
      { verify: apiKeyVerify },
    );
    const request: Record<string, unknown> = {
      headers: { authorization: 'Bearer agk_live_abc' },
    };

    await keyGuard.canActivate(httpContext(request));

    expect(request.authMethod).toBe('api_key');
    expect(verify).not.toHaveBeenCalled();
  });

  it('records no auth method when the token is rejected', async () => {
    getAllAndOverride.mockReturnValue(false);
    verify.mockRejectedValue(new Error('bad signature'));
    const request: Record<string, unknown> = {
      headers: { authorization: 'Bearer bad' },
    };

    await expect(guard.canActivate(httpContext(request))).rejects.toThrow();
    expect(request.authMethod).toBeUndefined();
    expect(request.bearerToken).toBeUndefined();
  });

  it('refuses an identity token that claims the reserved apikey: subject', async () => {
    getAllAndOverride.mockReturnValue(false);
    verify.mockResolvedValue({ subject: 'apikey:key_1' });

    await expect(
      guard.canActivate(
        httpContext({ headers: { authorization: 'Bearer identity-token' } }),
      ),
    ).rejects.toThrow('Invalid bearer token');
  });
});

describe('OidcAuthGuard with API key principals', () => {
  const reflectorMock = { getAllAndOverride: jest.fn() };
  const tokenVerify = jest.fn();
  const keyVerify = jest.fn();
  const guard = new OidcAuthGuard(
    reflectorMock as unknown as Reflector,
    { verify: tokenVerify },
    { verify: keyVerify },
  );

  const keyClaims = {
    subject: 'apikey:key_1',
    workspaceId: 'ws_1',
    apiKey: { id: 'key_1', agentId: null },
  };

  /** Public routes are off; @AllowApiKeys() is set to `allowed`. */
  function routeAllowsKeys(allowed: boolean) {
    reflectorMock.getAllAndOverride.mockImplementation((metadataKey: string) =>
      metadataKey === ALLOW_API_KEYS_KEY ? allowed : false,
    );
  }

  beforeEach(() => {
    reflectorMock.getAllAndOverride.mockReset();
    tokenVerify.mockReset();
    keyVerify.mockReset();
  });

  it('lets a key reach a handler marked @AllowApiKeys()', async () => {
    routeAllowsKeys(true);
    keyVerify.mockResolvedValue(keyClaims);
    const request: { headers: Record<string, string>; user?: unknown } = {
      headers: {
        authorization: 'Bearer agk_live_abc',
        'x-workspace-id': 'ws_1',
      },
    };

    await expect(guard.canActivate(httpContext(request))).resolves.toBe(true);
    expect(keyVerify).toHaveBeenCalledWith('agk_live_abc', 'ws_1');
    expect(request.user).toEqual(keyClaims);
    expect(tokenVerify).not.toHaveBeenCalled();
  });

  it('refuses a key on a handler without @AllowApiKeys()', async () => {
    routeAllowsKeys(false);
    keyVerify.mockResolvedValue(keyClaims);

    await expect(
      guard.canActivate(
        httpContext({
          headers: { authorization: 'Bearer agk_live_abc' },
        }),
      ),
    ).rejects.toMatchObject({
      code: ErrorCodes.WORKSPACE_ROLE_DENIED,
      httpStatus: 403,
    });
  });

  it('refuses a revoked or unknown key with 401', async () => {
    routeAllowsKeys(true);
    keyVerify.mockRejectedValue(new Error('revoked'));

    await expect(
      guard.canActivate(
        httpContext({ headers: { authorization: 'Bearer agk_live_dead' } }),
      ),
    ).rejects.toThrow('Invalid or revoked API key');
  });
});

function httpContext(request: object): ExecutionContext {
  return {
    getHandler: () => 'handler',
    getClass: () => 'class',
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as unknown as ExecutionContext;
}
