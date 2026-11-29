import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';

export function parseAddressMap(
  raw: string | undefined,
): Record<string, string> {
  if (!raw?.trim()) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && /^0x[a-fA-F0-9]{40}$/.test(v)) {
        out[k] = v.toLowerCase();
      }
    }
    return out;
  } catch {
    throw new AppError(
      ErrorCodes.VALIDATION_ERROR,
      'Invalid address map JSON in env',
      500,
    );
  }
}
