export interface ReadinessProbe {
  readonly name: string;
  ping(): Promise<void>;
}

export const READINESS_PROBES = Symbol('READINESS_PROBES');
