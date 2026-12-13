import { ApiProperty } from '@nestjs/swagger';

export class X402QuoteResponseDto {
  @ApiProperty() amountBaseUnits!: string;
  @ApiProperty() asset!: string;
  @ApiProperty() network!: string;
  @ApiProperty() payTo!: string;
}
export class DeliveryResponseDto {
  @ApiProperty() httpStatus!: number;
  @ApiProperty({ nullable: true, type: String }) contentType!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Untrusted data from the third party',
  })
  body!: string | null;
  @ApiProperty({ nullable: true, type: String }) error!: string | null;
}
