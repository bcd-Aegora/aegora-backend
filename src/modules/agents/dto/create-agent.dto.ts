import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  WALLET_CUSTODY_VALUES,
  type WalletCustody,
} from '../domain/wallet-custody';

/** EVM-style address when set. Never accept private keys. */
const WALLET_ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;

export class CreateAgentDto {
  @ApiProperty({ example: 'ResearchBot' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ example: 'sandbox-wallet-1' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  walletLabel?: string;

  @ApiPropertyOptional({
    example: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8',
    description: 'Public wallet address only — never a private key',
  })
  @IsOptional()
  @ValidateIf(
    (_, value) => value !== undefined && value !== null && value !== '',
  )
  @IsString()
  @Matches(WALLET_ADDRESS_PATTERN, {
    message: 'walletAddress must be a 0x-prefixed 40-hex-character address',
  })
  walletAddress?: string;

  @ApiPropertyOptional({ example: 'aegora-test-wallet' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  walletProvider?: string;

  @ApiPropertyOptional({ enum: WALLET_CUSTODY_VALUES, example: 'TEST_BOUNDED' })
  @IsOptional()
  @IsEnum(WALLET_CUSTODY_VALUES)
  walletCustody?: WalletCustody;

  @ApiPropertyOptional({ example: 'base-sepolia' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  network?: string;
}
