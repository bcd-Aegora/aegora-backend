import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';

export class SettlePaymentDto {
  @ApiProperty({ description: 'Payment request id from preflight' })
  @IsString()
  @MinLength(1)
  paymentRequestId!: string;
}
