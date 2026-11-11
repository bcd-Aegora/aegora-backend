import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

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

  @ApiPropertyOptional({ example: 'base-sepolia' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  network?: string;
}
