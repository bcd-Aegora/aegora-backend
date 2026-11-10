import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class DecideApprovalDto {
  @ApiPropertyOptional({
    description: 'Optional note recorded with the human decision',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;
}
