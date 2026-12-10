import {
  AbstractSigner,
  Signature,
  Transaction,
  TypedDataEncoder,
  computeAddress,
  getBytes,
  hashMessage,
  hexlify,
  keccak256,
  recoverAddress,
  type Provider,
  type Signer,
  type TransactionLike,
  type TransactionRequest,
  type TypedDataDomain,
  type TypedDataField,
} from 'ethers';

/**
 * Minimal KMS signing port so production deployments can use AWS KMS, GCP KMS,
 * or an HSM without storing raw secp256k1 private keys in `.env` or databases.
 *
 * Compatible with AWS KMS `GetPublicKeyCommand` (DER SubjectPublicKeyInfo) and
 * `SignCommand` (`SigningAlgorithm: 'ECDSA_SHA_256'`, `MessageType: 'DIGEST'`).
 */
export interface KmsSigningClient {
  getPublicKeyDer(keyId: string): Promise<Uint8Array>;
  signDigestDer(keyId: string, digest32: Uint8Array): Promise<Uint8Array>;
}

const SECP256K1_N =
  0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const SECP256K1_HALF_N = SECP256K1_N >> 1n;

/**
 * Extracts the uncompressed 65-byte secp256k1 public key (0x04 || X || Y) from a
 * DER-encoded SubjectPublicKeyInfo (SPKI) buffer as returned by AWS KMS / X.509.
 */
export function extractUncompressedSecp256k1PublicKey(
  spkiDer: Uint8Array,
): Uint8Array {
  // Standard secp256k1 SPKI is 88 bytes: 23-byte ASN.1 header + 65-byte uncompressed point (0x04...)
  // Locate the BIT STRING (tag 0x03, length 0x42, unused-bits 0x00, uncompressed prefix 0x04).
  for (let i = 0; i <= spkiDer.length - 68; i++) {
    if (
      spkiDer[i] === 0x03 &&
      spkiDer[i + 1] === 0x42 &&
      spkiDer[i + 2] === 0x00 &&
      spkiDer[i + 3] === 0x04
    ) {
      return spkiDer.slice(i + 3, i + 68);
    }
  }
  throw new Error(
    'Invalid SPKI public key: expected uncompressed 65-byte secp256k1 point',
  );
}

/**
 * Parses an ASN.1 DER-encoded ECDSA signature (`SEQUENCE { INTEGER r, INTEGER s }`)
 * and normalizes `s` to canonical low-s form per EIP-2.
 */
export function parseDerEcdsaSignature(der: Uint8Array): {
  r: string;
  s: string;
} {
  let offset = 0;
  if (der.length < 8 || der[offset++] !== 0x30) {
    throw new Error('Invalid DER signature: missing SEQUENCE tag');
  }
  // Skip sequence length (short or 1-byte long form)
  const seqLenByte = der[offset++];
  if ((seqLenByte & 0x80) !== 0) {
    offset += seqLenByte & 0x7f;
  }

  const readInteger = (): bigint => {
    if (offset >= der.length || der[offset++] !== 0x02) {
      throw new Error('Invalid DER signature: missing INTEGER tag');
    }
    const len = der[offset++];
    if (len === 0 || offset + len > der.length) {
      throw new Error('Invalid DER signature: invalid INTEGER length');
    }
    const slice = der.slice(offset, offset + len);
    offset += len;
    return BigInt(hexlify(slice));
  };

  const r = readInteger();
  let s = readInteger();
  if (r <= 0n || r >= SECP256K1_N || s <= 0n || s >= SECP256K1_N) {
    throw new Error('Invalid DER signature: r or s out of secp256k1 range');
  }
  if (s > SECP256K1_HALF_N) {
    s = SECP256K1_N - s;
  }
  return {
    r: `0x${r.toString(16).padStart(64, '0')}`,
    s: `0x${s.toString(16).padStart(64, '0')}`,
  };
}

/**
 * Ethers v6 `Signer` backed by an external KMS/HSM (`KmsSigningClient`).
 * Raw private key bytes never enter the Node.js process.
 */
export class KmsEthersSigner extends AbstractSigner {
  private cachedAddress: string | null = null;

  constructor(
    private readonly client: KmsSigningClient,
    private readonly keyId: string,
    provider?: Provider | null,
  ) {
    super(provider);
    if (!keyId.trim()) {
      throw new Error('KMS keyId is required');
    }
  }

  connect(provider: Provider | null): Signer {
    const next = new KmsEthersSigner(this.client, this.keyId, provider);
    next.cachedAddress = this.cachedAddress;
    return next;
  }

  async getAddress(): Promise<string> {
    if (this.cachedAddress) return this.cachedAddress;
    const spki = await this.client.getPublicKeyDer(this.keyId);
    const pubKey = extractUncompressedSecp256k1PublicKey(spki);
    this.cachedAddress = computeAddress(hexlify(pubKey));
    return this.cachedAddress;
  }

  async signDigest(digestHex: string): Promise<Signature> {
    const digestBytes = getBytes(digestHex);
    if (digestBytes.length !== 32) {
      throw new Error('Digest must be 32 bytes');
    }
    const address = await this.getAddress();
    const derSig = await this.client.signDigestDer(this.keyId, digestBytes);
    const { r, s } = parseDerEcdsaSignature(derSig);

    for (const v of [27, 28] as const) {
      const candidate = Signature.from({ r, s, v });
      if (
        recoverAddress(digestHex, candidate).toLowerCase() ===
        address.toLowerCase()
      ) {
        return candidate;
      }
    }
    throw new Error(
      'Failed to recover matching Ethereum address from KMS signature',
    );
  }

  async signMessage(message: string | Uint8Array): Promise<string> {
    const digest = hashMessage(message);
    const sig = await this.signDigest(digest);
    return sig.serialized;
  }

  async signTypedData(
    domain: TypedDataDomain,
    types: Record<string, TypedDataField[]>,
    value: Record<string, unknown>,
  ): Promise<string> {
    const digest = TypedDataEncoder.hash(domain, types, value);
    const sig = await this.signDigest(digest);
    return sig.serialized;
  }

  async signTransaction(tx: TransactionRequest): Promise<string> {
    const populated = this.provider ? await this.populateTransaction(tx) : tx;
    const { from: _from, ...unsignedFields } = populated;
    const unsignedTx = Transaction.from(
      unsignedFields as TransactionLike<string>,
    );
    const digest = keccak256(unsignedTx.unsignedSerialized);
    unsignedTx.signature = await this.signDigest(digest);
    return unsignedTx.serialized;
  }
}
