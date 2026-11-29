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
    EthersChainAdapter,
    {
      provide: CHAIN_PORT,
      inject: [
        ConfigService,
        DisabledChainAdapter,
        FakeChainAdapter,
        EthersChainAdapter,
      ],
      useFactory: (
        config: ConfigService,
        disabled: DisabledChainAdapter,
        fake: FakeChainAdapter,
        ethers: EthersChainAdapter,
      ) => {
        const mode = config.get<string>('CHAIN_ADAPTER') ?? 'disabled';
        if (mode === 'fake') return fake;
        if (mode === 'ethers') return ethers;
        return disabled;
      },
    },
  ],
  exports: [CHAIN_PORT],
})
export class BlockchainModule {}
