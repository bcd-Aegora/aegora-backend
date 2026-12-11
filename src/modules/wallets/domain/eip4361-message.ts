export type Eip4361MessageInput = {
  domain: string;
  address?: string;
  statement: string;
  uri: string;
  chainId: number;
  nonce: string;
  issuedAt: Date;
  expiresAt: Date;
};

/**
 * Formats a Sign-In with Ethereum (EIP-4361) message for wallet linking.
 * The server stores this exact text and verifies `personal_sign` against it.
 */
export function buildEip4361Message(input: Eip4361MessageInput): string {
  const lines = [
    `${input.domain} wants you to sign in with your Ethereum account:`,
    ...(input.address ? [input.address] : []),
    '',
    input.statement,
    '',
    `URI: ${input.uri}`,
    'Version: 1',
    `Chain ID: ${input.chainId}`,
    `Nonce: ${input.nonce}`,
    `Issued At: ${input.issuedAt.toISOString()}`,
    `Expiration Time: ${input.expiresAt.toISOString()}`,
  ];
  return lines.join('\n');
}
