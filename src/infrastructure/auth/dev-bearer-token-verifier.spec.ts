import { DevBearerTokenVerifier } from './dev-bearer-token-verifier';

describe('DevBearerTokenVerifier', () => {
  const verifier = new DevBearerTokenVerifier();

  it('accepts the demo token', async () => {
    await expect(verifier.verify('dev')).resolves.toEqual({
      subject: 'user_demo',
      workspaceId: 'ws_demo',
    });
  });

  it('accepts a custom subject', async () => {
    await expect(verifier.verify('dev:alice')).resolves.toEqual({
      subject: 'alice',
      workspaceId: 'ws_demo',
    });
  });

  it('rejects other tokens', async () => {
    await expect(verifier.verify('real-jwt')).rejects.toThrow(
      'Unrecognized development bearer token',
    );
  });
});
