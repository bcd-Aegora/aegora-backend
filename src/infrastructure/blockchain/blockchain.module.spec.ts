import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { BlockchainModule } from './blockchain.module';
import { ChainConfigError } from './chain.errors';
import { CHAIN_PORT } from './chain.port';
import { DisabledChainAdapter } from './disabled-chain.adapter';
import { FakeChainAdapter } from './fake-chain.adapter';

/** Boots the module the way the app does, so Nest runs its lifecycle hooks. */
async function start(settings: Record<string, string>) {
  const moduleRef = await Test.createTestingModule({
    imports: [BlockchainModule],
  })
    .overrideProvider(ConfigService)
    .useValue({ get: (name: string) => settings[name] })
    .compile();
  await moduleRef.init();
  return moduleRef;
}

describe('BlockchainModule startup', () => {
  it('starts without any chain settings, with the chain disabled', async () => {
    const app = await start({});

    expect(app.get(CHAIN_PORT)).toBeInstanceOf(DisabledChainAdapter);
    await app.close();
  });

  it('starts in fake mode without any chain settings', async () => {
    const app = await start({ CHAIN_ADAPTER: 'fake' });

    expect(app.get(CHAIN_PORT)).toBeInstanceOf(FakeChainAdapter);
    await app.close();
  });

  it('still refuses to start in ethers mode when settings are missing', async () => {
    await expect(start({ CHAIN_ADAPTER: 'ethers' })).rejects.toThrow(
      ChainConfigError,
    );
  });
});
