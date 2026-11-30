import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

const NON_NEGATIVE_INT_STRING = /^\d+$/;

export class CreatePreflightDto {
  @ApiProperty()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  agentId!: string;

  @ApiProperty({
    description: 'Client-supplied idempotency key for this payment intent',
  })
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  idempotencyKey!: string;

  @ApiProperty({
    example: '50000',
    description: 'Integer base units as string',
  })
  @IsString()
  @Matches(NON_NEGATIVE_INT_STRING)
  amountBaseUnits!: string;

  @ApiProperty({ example: 'USDC' })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  asset!: string;

  @ApiProperty({ example: 'eip155:84532' })
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  network!: string;

  @ApiProperty({ example: 'prov_weather' })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  providerId!: string;

  @ApiPropertyOptional({
    example: 'order-1042',
    description:
      'Your ID for this purchase. The same provider and order ID cannot be paid twice. Without it, an identical request is treated as a repeat for 24 hours.',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  orderId?: string;

  @ApiPropertyOptional({ example: 'data', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  category?: string | null;
}
