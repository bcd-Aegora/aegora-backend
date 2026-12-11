import { ApiProperty } from '@nestjs/swagger';
import type { ApproverStatus } from '../ports/wallet.repository';

export class LinkedWalletDto {
  @ApiProperty({
    description: 'EIP-55 checksummed EVM address linked to this user',
    example: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  })
  address!: string;

  @ApiProperty({
    enum: ['none', 'pending', 'active', 'failed'],
    description:
      'On-chain approver registration status derived from chain-sync jobs',
  })
  approverStatus!: ApproverStatus;
}

export class UnlinkWalletResponseDto {
  @ApiProperty({
    description: 'Whether a linked wallet was present and removed',
  })
  unlinked!: boolean;
}
