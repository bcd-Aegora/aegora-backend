export type ReadinessProbeKind = 'required' | 'info';

export type ReadinessProbeStatus = 'ok' | 'down' | 'skipped';

export interface ReadinessProbe {
  readonly name: string;
  /** Required probes fail `/health/ready`. Info probes are reported only. */
  readonly kind?: ReadinessProbeKind;
  ping(): Promise<void>;
}

export const READINESS_PROBES = Symbol('READINESS_PROBES');

/** Thrown by informational probes when a dependency is intentionally not configured. */
export class ReadinessSkippedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReadinessSkippedError';
  }
}
