import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Module({
  imports: [
    BullModule.forRootAsync({
      useFactory: (configService: ConfigService) => {
        const url = configService.get<string>('REDIS_URL');
        if (!url) {
          throw new Error('REDIS_URL is required to start the API');
        }

        return {
          connection: { url },
        };
      },
      inject: [ConfigService],
    }),
  ],
})
export class QueueModule {}
