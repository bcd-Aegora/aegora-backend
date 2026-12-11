import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { MAX_WORKSPACE_APPROVERS } from '../domain/approver-set';

export class ReplaceApproversDto {
  @ApiProperty({
    type: [String],
    minItems: 1,
    maxItems: MAX_WORKSPACE_APPROVERS,
    example: ['0x1111111111111111111111111111111111111111'],
    description:
      'The complete desired approver set. Addresses not listed are deactivated.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_WORKSPACE_APPROVERS)
  @IsString({ each: true })
  approvers!: string[];

  @ApiProperty({
    minimum: 1,
    maximum: MAX_WORKSPACE_APPROVERS,
    example: 1,
    description:
      'Signatures required for a REVIEW approval. Must not exceed the number of approvers.',
  })
  @IsInt()
  @Min(1)
  @Max(MAX_WORKSPACE_APPROVERS)
  threshold!: number;
}
