import { ApiProperty } from '@nestjs/swagger';
import { IsEthereumAddress, IsString, Matches } from 'class-validator';

export class SubmitApprovalSignatureDto {
  @ApiProperty({
    description: 'Address of the connected Workspace Approver wallet',
  })
  @IsEthereumAddress()
  signerAddress!: string;

  @ApiProperty({
    description: 'EIP-712 signature over the exact payment authorization',
  })
  @IsString()
  @Matches(/^0x[0-9a-fA-F]+$/)
  signature!: string;
}
