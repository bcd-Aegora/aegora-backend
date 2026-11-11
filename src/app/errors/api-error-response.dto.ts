import { ApiProperty } from '@nestjs/swagger';

/** Structured error payload returned by `ApiExceptionFilter`. */
export class ApiErrorDetailDto {
  @ApiProperty({
    description: 'Stable machine-readable error code',
    example: 'POLICY_NOT_FOUND',
  })
  code!: string;

  @ApiProperty({
    description: 'Human-readable explanation (no stack traces)',
  })
  message!: string;

  @ApiProperty({
    description: 'Correlation id for support and audit trails',
    format: 'uuid',
  })
  correlationId!: string;
}

export class ApiErrorResponseDto {
  @ApiProperty({ type: ApiErrorDetailDto })
  error!: ApiErrorDetailDto;
}
