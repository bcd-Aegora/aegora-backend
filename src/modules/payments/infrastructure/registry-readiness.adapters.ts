import { Injectable } from '@nestjs/common';
import { RegistryReadinessQuery } from '../../chain-sync/application/registry-readiness.query';
import type {
  RegistryReadinessPort,
  RegistryReadinessResult,
} from '../ports/registry-readiness.port';

/** PAYMENT_MANAGER_MODE=rpc-v2: the V2 contracts need Registry records first. */
@Injectable()
export class ChainSyncRegistryReadiness implements RegistryReadinessPort {
  constructor(private readonly query: RegistryReadinessQuery) {}

  check(input: Parameters<RegistryReadinessPort['check']>[0]) {
    return this.query.check(input);
  }
}

/** Other modes: no on-chain Registry is involved in settlement. */
@Injectable()
export class NoRegistryRequired implements RegistryReadinessPort {
  check(): Promise<RegistryReadinessResult> {
    return Promise.resolve({ state: 'READY' });
  }
}
