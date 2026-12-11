/**
 * Puts agents, active policies and services that existed before V2 chain-sync
 * onto the Protocol V2 Registry (ADR-0017 §10).
 *
 *   npm run chain:v2-backfill -- [--workspace=<id>] [--dry-run]
 *
 * On the VPS: docker compose -f docker-compose.prod.yml exec api npm run chain:v2-backfill
 *
 * Needs the same environment as the API (PAYMENT_MANAGER_MODE=rpc-v2), and the
 * API running: this script only enqueues jobs, and the API's worker applies
 * them with its registrar key. Safe to rerun. Exits 1 if any job failed or
 * did not finish.
 */
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ChainSyncBackfill } from '../modules/chain-sync/application/chain-sync-backfill';
import { ChainSyncBackfillModule } from '../modules/chain-sync/chain-sync-backfill.module';

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const workspaceId = args
    .find((arg) => arg.startsWith('--workspace='))
    ?.slice('--workspace='.length);

  const mode = (process.env.PAYMENT_MANAGER_MODE ?? '').trim().toLowerCase();
  if (mode !== 'rpc-v2') {
    console.error(
      'chain:v2-backfill needs PAYMENT_MANAGER_MODE=rpc-v2; in other modes the worker skips Registry writes.',
    );
    return 1;
  }

  const app = await NestFactory.createApplicationContext(
    ChainSyncBackfillModule,
    { logger: ['error', 'warn'] },
  );
  try {
    const report = await app.get(ChainSyncBackfill).run({
      workspaceId,
      dryRun,
      log: (line) => console.log(line),
    });
    console.log(JSON.stringify(report, null, 2));
    if (dryRun) return 0;
    return report.problems.length === 0 && report.unfinished === 0 ? 0 : 1;
  } finally {
    await app.close();
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    new Logger('chain:v2-backfill').error(
      error instanceof Error ? error.message : String(error),
    );
    process.exit(1);
  });
