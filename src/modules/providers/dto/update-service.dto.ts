import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';

/** Only display details are editable. payTo, network and externalKey are fixed at registration. */
export class UpdatePaidServiceDto {
  @ApiPropertyOptional({ example: 'Research feed' })
  @ValidateIf((_, value) => value !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({
    example: 'data',
    nullable: true,
    description: 'Send null to clear the category',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  category?: string | null;
}
