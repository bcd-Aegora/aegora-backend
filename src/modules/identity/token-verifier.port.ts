import { AccessTokenClaims } from './access-token-claims';

export interface TokenVerifier {
  verify(token: string): Promise<AccessTokenClaims>;
}

export const TOKEN_VERIFIER = Symbol('TOKEN_VERIFIER');
