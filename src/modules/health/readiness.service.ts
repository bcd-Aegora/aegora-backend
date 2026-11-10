import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { READINESS_PROBES, ReadinessProbe } from './readiness-probe';

type ReadinessCheck = {
  name: string;
  status: 'ok' | 'down';
};

@Injectable()
export class ReadinessService {
  constructor(
    @Inject(READINESS_PROBES) private readonly probes: ReadinessProbe[],
  ) {}

  async check(): Promise<{ status: 'ok'; checks: ReadinessCheck[] }> {
    const checks = await Promise.all(
      this.probes.map(async (probe) => {
        try {
          await probe.ping();
          return { name: probe.name, status: 'ok' as const };
        } catch {
          return { name: probe.name, status: 'down' as const };
        }
      }),
    );

    if (checks.some((check) => check.status === 'down')) {
      throw new ServiceUnavailableException({
        status: 'unavailable',
        checks,
      });
    }

    return { status: 'ok', checks };
  }
}
