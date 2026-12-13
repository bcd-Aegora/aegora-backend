import { decodePaymentSignatureHeader } from '@x402/core/http';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { X402_USDC, X402_USDC_EXTRA } from '../domain/x402-service';
import { signX402Payment } from './x402-signer';

it('signs a real EIP-3009 payload for test USDC', async () => {
  const key = generatePrivateKey();
  const signed = await signX402Payment(key, {
    x402Version: 2,
    resource: { url: 'https://service.example/rates' },
    accepts: [
      {
        scheme: 'exact',
        network: 'eip155:84532',
        asset: X402_USDC,
        amount: '1000',
        payTo: '0x00000000000000000000000000000000000000a1',
        maxTimeoutSeconds: 300,
        extra: { ...X402_USDC_EXTRA },
      },
    ],
  });
  expect(signed.payerAddress).toBe(privateKeyToAccount(key).address);
  expect(signed.nonce).toMatch(/^0x[0-9a-fA-F]{64}$/);
  expect(signed.validBefore.getTime()).toBeGreaterThan(Date.now());
  expect(decodePaymentSignatureHeader(signed.header).accepted.amount).toBe(
    '1000',
  );
});
