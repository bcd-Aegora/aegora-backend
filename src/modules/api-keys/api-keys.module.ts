import { Global, Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { API_KEY_VERIFIER } from '../identity/oidc-auth.guard';
import { WorkspaceAccessModule } from '../identity/workspace-access.module';
import { ApiKeysController } from './api-keys.controller';
import { ApiKeysService } from './api-keys.service';

@Global()
@Module({
  imports: [DatabaseModule, WorkspaceAccessModule],
  controllers: [ApiKeysController],
  providers: [
    ApiKeysService,
    { provide: API_KEY_VERIFIER, useExisting: ApiKeysService },
  ],
  exports: [ApiKeysService, API_KEY_VERIFIER],
})
export class ApiKeysModule {}
