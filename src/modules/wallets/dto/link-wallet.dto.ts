import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class LinkWalletDto {
  @ApiProperty({
    description:
      'Hex-encoded personal_sign signature over the challenge message',
    example: '0x...',
  })
  @IsString()
  @IsNotEmpty()
  signature!: string;

  @ApiPropertyOptional({
    description:
      'Optional challenge nonce. When omitted, verifies against the caller most recent challenge.',
  })
  @IsOptional()
  @IsString()
  nonce?: string;
}
