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

  @ApiPropertyOptional({
    description:
      'EIP-712 PaymentApproval signature from the approver wallet. Required in rpc-v2 mode for approve; ignored in other modes and for reject.',
  })
  @IsOptional()
  @IsString()
  signature?: string | null;
}
