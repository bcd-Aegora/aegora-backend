import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class CreateWalletChallengeDto {
  @ApiPropertyOptional({
    description:
      'Optional EVM address to bind into the EIP-4361 message. When provided, the submitted signature must recover to this address.',
    example: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
  })
  @IsOptional()
  @IsString()
  address?: string;
}

export class WalletChallengeResponseDto {
  @ApiProperty({ description: 'One-time server nonce bound to this challenge' })
  nonce!: string;

  @ApiProperty({
    description:
      'Exact EIP-4361 text to sign with personal_sign in the browser wallet',
  })
  message!: string;

  @ApiProperty({
    description: 'ISO-8601 timestamp when this challenge expires (10 minutes)',
  })
  expiresAt!: string;
}
