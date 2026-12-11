import { ApiProperty } from '@nestjs/swagger';

export class ApprovalSigningPayloadResponseDto {
  @ApiProperty({
    description: 'EIP-712 domain bound to AegoraPaymentManager v2 and CHAIN_ID',
  })
  domain!: {
    name: string;
    version: string;
    chainId: number;
    verifyingContract: string;
  };

  @ApiProperty({
    description: 'EIP-712 type definitions for PaymentApproval',
  })
  types!: Record<string, Array<{ name: string; type: string }>>;

  @ApiProperty({ example: 'PaymentApproval' })
  primaryType!: 'PaymentApproval';

  @ApiProperty({
    description:
      'Exact EIP-712 PaymentApproval message (uint fields serialized as decimal strings)',
  })
  message!: Record<string, string>;
}
