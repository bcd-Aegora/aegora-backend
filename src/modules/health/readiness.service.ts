import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  READINESS_PROBES,
  ReadinessSkippedError,
  type ReadinessProbe,
  type ReadinessProbeKind,
  type ReadinessProbeStatus,
} from './readiness-probe';

export type ReadinessCheck = {
  name: string;
  kind: ReadinessProbeKind;
  status: ReadinessProbeStatus;
  detail?: string;
};

@Injectable()
export class ReadinessService {
  constructor(
    @Inject(READINESS_PROBES) private readonly probes: ReadinessProbe[],
  ) {}

  async check(): Promise<{ status: 'ok'; checks: ReadinessCheck[] }> {
    const checks = await Promise.all(
      this.probes.map(async (probe) => {
        const kind: ReadinessProbeKind = probe.kind ?? 'required';
        try {
          await probe.ping();
          return {
            name: probe.name,
            kind,
            status: 'ok' as const,
          };
        } catch (error) {
          const detail = safeDetail(error);
          if (kind === 'info' && isSkipped(error)) {
            return {
              name: probe.name,
              kind,
              status: 'skipped' as const,
              detail,
            };
          }
          return {
            name: probe.name,
            kind,
            status: 'down' as const,
            ...(detail ? { detail } : {}),
          };
        }
      }),
    );

    const requiredDown = checks.some(
      (check) => check.kind === 'required' && check.status === 'down',
    );
    if (requiredDown) {
      throw new ServiceUnavailableException({
        status: 'unavailable',
        checks,
      });
    }

    return { status: 'ok', checks };
  }
}

function isSkipped(error: unknown): boolean {
  return error instanceof ReadinessSkippedError;
}

export { ReadinessSkippedError };

function safeDetail(error: unknown): string | undefined {
  if (!(error instanceof Error) || !error.message) {
    return undefined;
  }
  // Never echo connection strings, keys, or host:port material into health JSON.
  const scrubbed = error.message
    .replace(/password=[^\s&]+/gi, 'password=[redacted]')
    .replace(/0x[a-fA-F0-9]{64}/g, '0x[redacted]')
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '[redacted-host]');
  if (/super-secret|private.?key|postgres:\/\//i.test(scrubbed)) {
    return undefined;
  }
  // Cap length; prefer short operator hints over stack dumps.
  return scrubbed.slice(0, 120);
}
