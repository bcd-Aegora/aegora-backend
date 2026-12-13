import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreatePaidServiceDto {
  @ApiProperty({
    example: 'prov_demo',
    description: 'Stable key used as paymentRequest.providerId',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  @Matches(/^[a-zA-Z0-9_-]+$/)
  externalKey!: string;

  @ApiProperty({ example: 'Research feed' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @ApiProperty({ example: '0x00000000000000000000000000000000000000a1' })
  @IsString()
  @Matches(/^0x[a-fA-F0-9]{40}$/)
  payTo!: string;

  @ApiProperty({ example: 'eip155:84532' })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  network!: string;

  @ApiPropertyOptional({ example: 'data' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  category?: string;

  @ApiPropertyOptional({
    example: 'https://service.example/rates',
    description:
      'x402 endpoint Aegora calls and pays. Set with maxPriceBaseUnits. Owner or Admin only.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  endpointUrl?: string;

  @ApiPropertyOptional({
    example: '5000',
    description: 'Highest price in USDC base units',
  })
  @IsOptional()
  @IsString()
  @Matches(/^[1-9]\d{0,38}$/)
  maxPriceBaseUnits?: string;
}
