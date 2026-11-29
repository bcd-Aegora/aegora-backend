import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class OpenIncidentDto {
  @ApiProperty({
    example: 'Provider outage — pause agent payments until cleared',
  })
  @IsString()
  @MinLength(1)
  @MaxLength(280)
  summary!: string;

  @ApiPropertyOptional({
    description: 'Omit for a workspace-wide incident',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  agentId?: string | null;
}
