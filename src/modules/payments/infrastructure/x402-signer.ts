import { x402Client } from '@x402/core/client';
import { encodePaymentSignatureHeader } from '@x402/core/http';
import type { PaymentRequired } from '@x402/core/types';
import { ExactEvmScheme } from '@x402/evm';
import { privateKeyToAccount } from 'viem/accounts';

export async function signX402Payment(
  privateKey: `0x${string}`,
  required: PaymentRequired,
): Promise<{
  header: string;
  payerAddress: string;
  nonce: string;
  validBefore: Date;
}> {
  const account = privateKeyToAccount(privateKey);
  const client = new x402Client().register(
    'eip155:*',
    new ExactEvmScheme(account),
  );
  const payload = await client.createPaymentPayload(required);
  const authorization = (
    payload.payload as {
      authorization?: { nonce?: string; validBefore?: string };
    }
  ).authorization;
  if (!authorization?.nonce || !authorization.validBefore) {
    throw new Error('Signed payload has no EIP-3009 authorization');
  }
  return {
    header: encodePaymentSignatureHeader(payload),
    payerAddress: account.address,
    nonce: authorization.nonce,
    validBefore: new Date(Number(authorization.validBefore) * 1000),
  };
}
