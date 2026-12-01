import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

export class CreateWorkspaceDto {
  @ApiProperty({ example: 'Northwind finance' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;
}
