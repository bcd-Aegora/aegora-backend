import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { CHAIN_PORT } from './chain.port';
import { DisabledChainAdapter } from './disabled-chain.adapter';
import { FakeChainAdapter } from './fake-chain.adapter';
import { EthersChainAdapter } from './ethers-chain.adapter';

@Module({
  imports: [ConfigModule],
  providers: [
    DisabledChainAdapter,
    FakeChainAdapter,
    {
      provide: CHAIN_PORT,
      inject: [ConfigService, DisabledChainAdapter, FakeChainAdapter],
      useFactory: (
        config: ConfigService,
        disabled: DisabledChainAdapter,
        fake: FakeChainAdapter,
      ) => {
        const mode = config.get<string>('CHAIN_ADAPTER') ?? 'disabled';
        if (mode === 'fake') return fake;
        // Created only when selected: Nest runs the startup checks of every
        // provider it holds, and these need a live chain and signing keys.
        if (mode === 'ethers') return new EthersChainAdapter(config);
        return disabled;
      },
    },
  ],
  exports: [CHAIN_PORT],
})
export class BlockchainModule {}
