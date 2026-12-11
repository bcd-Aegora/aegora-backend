import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { MembershipsModule } from '../memberships/memberships.module';
import { WalletsModule } from '../wallets/wallets.module';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';

/** The signed-in person's own account (`GET /v1/me`). */
@Module({
  imports: [IdentityModule, MembershipsModule, WalletsModule],
  controllers: [AccountController],
  providers: [AccountService],
})
export class AccountModule {}
