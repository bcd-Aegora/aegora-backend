import { SetMetadata } from '@nestjs/common';

export const ALLOW_API_KEYS_KEY = 'allowApiKeys';

/**
 * Opts a handler into API key callers. Handlers without it reject key
 * principals (default deny), so a new route stays closed to machines until it
 * is deliberately marked. Each marked handler must still pass a grantable
 * permission check.
 */
export const AllowApiKeys = () => SetMetadata(ALLOW_API_KEYS_KEY, true);
