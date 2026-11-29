import { ForbiddenException } from '@nestjs/common';

/** Dev bootstrap is local-only — production must fail closed. */
export function assertBootstrapAllowed(nodeEnv: string | undefined): void {
  if ((nodeEnv ?? 'development') === 'production') {
    throw new ForbiddenException('Dev bootstrap is disabled in production');
  }
}
