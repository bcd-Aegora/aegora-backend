import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { DevBootstrapController } from './dev-bootstrap.controller';
import { DevBootstrapService } from './dev-bootstrap.service';

@Module({
  imports: [DatabaseModule],
  controllers: [DevBootstrapController],
  providers: [DevBootstrapService],
})
export class DevModule {}
