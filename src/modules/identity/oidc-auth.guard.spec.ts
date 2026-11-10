import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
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
