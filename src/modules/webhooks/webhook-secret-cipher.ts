import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

/** DI token for the 32-byte data key, or `null` when the deployment has none. */
export const WEBHOOK_SECRET_KEY = Symbol('WEBHOOK_SECRET_KEY');

/** Bump when the key or algorithm changes; rows record the version they used. */
export const WEBHOOK_SECRET_KEY_VERSION = 1;

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const KEY_BYTES = 32;

export type EncryptedSigningSecret = {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: number;
};

/**
 * Parses `WEBHOOK_SECRET_ENCRYPTION_KEY`: standard base64 of exactly 32 bytes.
 * Never echoes the value in errors.
 */
export function parseWebhookSecretKey(raw: string | undefined): Buffer | null {
  const value = raw?.trim();
  if (!value) return null;
  const key = Buffer.from(value, 'base64');
  if (key.length !== KEY_BYTES || key.toString('base64') !== value) {
    throw new Error(
      'WEBHOOK_SECRET_ENCRYPTION_KEY must be base64 for exactly 32 bytes',
    );
  }
  return key;
}

/**
 * Encrypts a signing secret. `associatedData` (the workspace id) is bound into
 * the GCM tag, so a ciphertext copied to another workspace will not decrypt.
 */
export function encryptSigningSecret(
  plaintext: string,
  key: Buffer,
  associatedData: string,
): EncryptedSigningSecret {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(Buffer.from(associatedData, 'utf8'));
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  return {
    ciphertext: ciphertext.toString('base64'),
    iv: iv.toString('base64'),
    authTag: cipher.getAuthTag().toString('base64'),
    keyVersion: WEBHOOK_SECRET_KEY_VERSION,
  };
}

/** Throws if the key, IV, tag, or associated data does not match. */
export function decryptSigningSecret(
  encrypted: { ciphertext: string; iv: string; authTag: string },
  key: Buffer,
  associatedData: string,
): string {
  const decipher = createDecipheriv(
    ALGORITHM,
    key,
    Buffer.from(encrypted.iv, 'base64'),
  );
  decipher.setAAD(Buffer.from(associatedData, 'utf8'));
  decipher.setAuthTag(Buffer.from(encrypted.authTag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(encrypted.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}
