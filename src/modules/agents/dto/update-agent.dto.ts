import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class UpdateAgentDto {
  @ApiPropertyOptional({ example: 'ResearchBot v2' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ example: 'sandbox-wallet-2', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  walletLabel?: string | null;

  @ApiPropertyOptional({ example: 'hardhat', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  network?: string | null;
}
