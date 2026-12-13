import type { ConfigService } from '@nestjs/config';
import { ErrorCodes } from '../../../app/errors/error-codes';
import type { ProvidersService } from '../../providers/providers.service';
import type { SettlementContext } from '../ports/settlement-context.port';
import { X402PaidServiceGate } from './x402-paid-service.gate';

const env: Record<string, string> = {
  PAYMENT_MANAGER_MODE: 'inprocess',
  PAYMENT_ADAPTER: 'x402',
  PAYMENT_SIGNER_MODE: 'env',
  PAYMENT_SIGNER_PRIVATE_KEY: `0x${'1'.repeat(64)}`,
  BLOCKCHAIN_RPC_URL: 'https://rpc.example',
};
const context = {
  workspaceId: 'ws',
  providerId: 'fx',
  asset: 'USDC',
  network: 'eip155:84532',
} as SettlementContext;
const gate = (
  patch = {},
  found: unknown = { providerActive: true, service: { status: 'ACTIVE' } },
) =>
  new X402PaidServiceGate(
    { get: (key: string) => ({ ...env, ...patch })[key] } as ConfigService,
    {
      findUrlService: () => Promise.resolve(found),
    } as unknown as ProvidersService,
  );

it('passes a payable URL service and ignores other providers', async () => {
  await expect(gate().assertPayable(context)).resolves.toBeUndefined();
  await expect(
    gate({ PAYMENT_ADAPTER: 'stub' }, null).assertPayable(context),
  ).resolves.toBeUndefined();
});

it.each([
  [{ PAYMENT_ADAPTER: 'stub' }],
  [{ PAYMENT_MANAGER_MODE: 'rpc' }],
  [{ PAYMENT_MANAGER_MODE: 'rpc-v2' }],
  [{ BLOCKCHAIN_RPC_URL: '' }],
  [{ PAYMENT_SIGNER_PRIVATE_KEY: '' }],
])('refuses configuration %j', async (patch) => {
  await expect(gate(patch).assertPayable(context)).rejects.toMatchObject({
    code: ErrorCodes.PAYMENT_SETTLEMENT_DENIED,
  });
});

it('refuses a paused service, another asset and another network', async () => {
  await expect(
    gate(
      {},
      { providerActive: true, service: { status: 'PAUSED' } },
    ).assertPayable(context),
  ).rejects.toThrow();
  await expect(
    gate().assertPayable({ ...context, asset: 'EURC' }),
  ).rejects.toThrow();
  await expect(
    gate().assertPayable({ ...context, network: 'eip155:8453' }),
  ).rejects.toThrow();
});
