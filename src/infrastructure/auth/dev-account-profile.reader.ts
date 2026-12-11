import { Injectable } from '@nestjs/common';
import type {
  AccountProfile,
  AccountProfileReader,
} from '../../modules/identity/ports/account-profile.port';

/**
 * Local-only reader, selected with `DevBearerTokenVerifier` (JWT_ISSUER unset
 * outside production). `Bearer dev` users have no email and no IdP, so they
 * are reported as verified to keep local console flows usable. With no email,
 * nothing can be bound to an invite.
 */
@Injectable()
export class DevAccountProfileReader implements AccountProfileReader {
  async read(): Promise<AccountProfile> {
    return { email: null, emailVerified: true };
  }
}
