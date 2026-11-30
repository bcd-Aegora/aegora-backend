import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsISO8601, IsOptional, Matches } from 'class-validator';
import type { DailyDecisionCounts } from '../domain/decision-counts';

export class DecisionCountsQueryDto {
  @ApiPropertyOptional({
    description: 'UTC day to count. Defaults to today.',
    example: '2026-11-30',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'day must be YYYY-MM-DD' })
  @IsISO8601({ strict: true })
  day?: string;
}

export class DecisionCountsResponseDto {
  @ApiProperty({ description: 'UTC day, YYYY-MM-DD' })
  day!: string;

  @ApiProperty()
  allow!: number;

  @ApiProperty()
  review!: number;

  @ApiProperty()
  block!: number;

  @ApiProperty()
  total!: number;
}

export function toDecisionCountsResponse({
  day,
  counts,
}: DailyDecisionCounts): DecisionCountsResponseDto {
  return {
    day,
    allow: counts.ALLOW,
    review: counts.REVIEW,
    block: counts.BLOCK,
    total: counts.ALLOW + counts.REVIEW + counts.BLOCK,
  };
}
