import { ApiProperty } from '@nestjs/swagger';
import { WorkspaceSummaryDto } from '../../memberships/dto/membership-response.dto';
import { LinkedWalletDto } from '../../wallets/dto/wallet-response.dto';
import type { AccountStatus } from '../account.service';

export class AccountStatusDto {
  @ApiProperty({ description: 'IdP subject of the signed-in person' })
  subject!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Email the IdP holds for this person, verified or not; null when the IdP shares none',
  })
  email!: string | null;

  @ApiProperty({
    description:
      'True only when the IdP says the email is verified, read live from the IdP when the access token does not already say so. Invites bind only to a verified email.',
  })
  emailVerified!: boolean;

  @ApiProperty({
    type: WorkspaceSummaryDto,
    isArray: true,
    description:
      'Workspaces this person belongs to, after binding any invites to a verified email',
  })
  workspaces!: WorkspaceSummaryDto[];

  @ApiProperty({
    type: LinkedWalletDto,
    nullable: true,
    description:
      'Linked approval wallet for EIP-712 REVIEW signatures, or null when none is linked',
  })
  wallet!: LinkedWalletDto | null;
}

export function toAccountStatusDto(status: AccountStatus): AccountStatusDto {
  return {
    subject: status.subject,
    email: status.email,
    emailVerified: status.emailVerified,
    workspaces: status.workspaces.map((row) => ({
      id: row.id,
      name: row.name,
      role: row.role,
    })),
    wallet: status.wallet
      ? {
          address: status.wallet.address,
          approverStatus: status.wallet.approverStatus,
        }
      : null,
  };
}
