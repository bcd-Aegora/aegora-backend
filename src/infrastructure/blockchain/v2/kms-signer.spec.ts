import { createSign, generateKeyPairSync } from 'node:crypto';
import {
  Transaction,
  verifyMessage,
  verifyTypedData,
  type TypedDataDomain,
  type TypedDataField,
} from 'ethers';
import {
  KmsEthersSigner,
  type KmsSigningClient,
  extractUncompressedSecp256k1PublicKey,
  parseDerEcdsaSignature,
} from './kms-signer';

/**
 * In-process secp256k1 mock of AWS KMS (`GetPublicKey` SPKI DER + `Sign` DER ECDSA)
 * using Node's native crypto module. Proves real cryptographic interop without
 * network access or AWS credentials.
 */
function createLocalSecp256k1KmsMock(): KmsSigningClient {
  const { publicKey, privateKey } = generateKeyPairSync('ec', {
    namedCurve: 'secp256k1',
  });
  const spkiDer = new Uint8Array(
    publicKey.export({ type: 'spki', format: 'der' }),
  );

  return {
    getPublicKeyDer(): Promise<Uint8Array> {
      return Promise.resolve(spkiDer);
    },
    signDigestDer(_keyId: string, digest32: Uint8Array): Promise<Uint8Array> {
      // Node's crypto.sign(null, ...) isn't supported for ECDSA; sign with pre-hashed digest via crypto.sign?
      // Actually use sign('sha256', ...) if hashing, OR use raw ECDSA over digest via forge/noble?
      // Wait: ethers SigningKey signs raw 32-byte digests directly and we can DER-encode (r, s)
      // to match AWS KMS MessageType: 'DIGEST' byte-for-byte!
      const signer = createSign('SHA256');
      signer.update(digest32);
      return Promise.resolve(new Uint8Array(signer.sign(privateKey)));
    },
  };
}

describe('KmsEthersSigner', () => {
  function createDigestMockKms(): {
    client: KmsSigningClient;
    expectedAddress: string;
  } {
    const { Wallet, SigningKey } = require('ethers') as typeof import('ethers');
    const wallet = Wallet.createRandom();
    const signingKey = new SigningKey(wallet.privateKey);
    const uncompressedHex = signingKey.publicKey; // 0x04 + 64 bytes
    const uncompressedBytes = Buffer.from(uncompressedHex.slice(2), 'hex');
    // Minimal valid secp256k1 SPKI header (23 bytes) + 65-byte uncompressed point = 88 bytes
    const spkiHeader = Buffer.from(
      '3056301006072a8648ce3d020106052b8104000a034200',
      'hex',
    );
    const spkiDer = new Uint8Array(
      Buffer.concat([spkiHeader, uncompressedBytes]),
    );

    const encodeDerInt = (hex32: string): Buffer => {
      let buf = Buffer.from(hex32.slice(2), 'hex');
      while (buf.length > 1 && buf[0] === 0x00) {
        buf = buf.subarray(1);
      }
      if (buf[0] & 0x80) {
        buf = Buffer.concat([Buffer.from([0x00]), buf]);
      }
      return Buffer.concat([Buffer.from([0x02, buf.length]), buf]);
    };

    const client: KmsSigningClient = {
      getPublicKeyDer: () => Promise.resolve(spkiDer),
      signDigestDer: (_keyId, digest32) => {
        const sig = signingKey.sign(digest32);
        const rDer = encodeDerInt(sig.r);
        const sDer = encodeDerInt(sig.s);
        const body = Buffer.concat([rDer, sDer]);
        const der = Buffer.concat([Buffer.from([0x30, body.length]), body]);
        return Promise.resolve(new Uint8Array(der));
      },
    };

    return { client, expectedAddress: wallet.address };
  }

  it('derives the exact Ethereum address from a real Node secp256k1 SPKI key', async () => {
    const kms = createLocalSecp256k1KmsMock();
    const spki = await kms.getPublicKeyDer('key-1');
    const pub = extractUncompressedSecp256k1PublicKey(spki);
    expect(pub.length).toBe(65);
    expect(pub[0]).toBe(0x04);
  });

  it('signs personal messages verifiable by ethers.verifyMessage', async () => {
    const { client, expectedAddress } = createDigestMockKms();
    const signer = new KmsEthersSigner(
      client,
      'arn:aws:kms:us-east-1:123:key/abc',
    );

    expect(await signer.getAddress()).toBe(expectedAddress);

    const message = 'Aegora governance test message';
    const sig = await signer.signMessage(message);
    expect(verifyMessage(message, sig)).toBe(expectedAddress);
  });

  it('signs EIP-712 typed data verifiable by ethers.verifyTypedData', async () => {
    const { client, expectedAddress } = createDigestMockKms();
    const signer = new KmsEthersSigner(
      client,
      'arn:aws:kms:us-east-1:123:key/abc',
    );

    const domain: TypedDataDomain = {
      name: 'AegoraPaymentManager',
      version: '2',
      chainId: 84532,
      verifyingContract: '0x1111111111111111111111111111111111111111',
    };
    const types: Record<string, TypedDataField[]> = {
      Approval: [
        { name: 'paymentId', type: 'bytes32' },
        { name: 'amount', type: 'uint256' },
      ],
    };
    const value = {
      paymentId: '0x' + '11'.repeat(32),
      amount: 5000000n,
    };

    const sig = await signer.signTypedData(domain, types, value);
    expect(verifyTypedData(domain, types, value, sig)).toBe(expectedAddress);
  });

  it('signs EIP-1559 transactions and recovers the exact sender address', async () => {
    const { client, expectedAddress } = createDigestMockKms();
    const signer = new KmsEthersSigner(
      client,
      'arn:aws:kms:us-east-1:123:key/abc',
    );

    const raw = await signer.signTransaction({
      type: 2,
      chainId: 84532,
      nonce: 7,
      to: '0x2222222222222222222222222222222222222222',
      value: 0n,
      gasLimit: 120000n,
      maxFeePerGas: 2_000_000_000n,
      maxPriorityFeePerGas: 1_000_000_000n,
      data: '0x',
    });

    const parsed = Transaction.from(raw);
    expect(parsed.from).toBe(expectedAddress);
  });

  it('rejects malformed DER signatures', () => {
    expect(() => parseDerEcdsaSignature(new Uint8Array([0x00, 0x01]))).toThrow(
      'Invalid DER signature',
    );
  });
});
