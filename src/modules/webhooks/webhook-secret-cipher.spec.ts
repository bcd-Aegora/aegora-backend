import { randomBytes } from 'node:crypto';
import {
  decryptSigningSecret,
  encryptSigningSecret,
  parseWebhookSecretKey,
} from './webhook-secret-cipher';

const KEY = randomBytes(32);
const SECRET = 'whsec_0123456789abcdef0123456789abcdef0123456789abcdef';

// Same 32 bytes, but the unused low bits of the last data character are set.
// Node's decoder accepts it, so only the canonical re-encode check rejects it.
function nonCanonicalKey(key: Buffer): string {
  const alphabet =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const canonical = key.toString('base64');
  const lastData = canonical.length - 2;
  const flipped = alphabet[alphabet.indexOf(canonical[lastData]) ^ 1];
  return canonical.slice(0, lastData) + flipped + canonical.slice(lastData + 1);
}

describe('webhook signing secret cipher', () => {
  it('round-trips a signing secret for the same workspace', () => {
    const encrypted = encryptSigningSecret(SECRET, KEY, 'ws_1');
    expect(decryptSigningSecret(encrypted, KEY, 'ws_1')).toBe(SECRET);
  });

  it('never stores the plaintext and uses a fresh IV each time', () => {
    const first = encryptSigningSecret(SECRET, KEY, 'ws_1');
    const second = encryptSigningSecret(SECRET, KEY, 'ws_1');
    expect(JSON.stringify(first)).not.toContain(SECRET);
    expect(first.iv).not.toBe(second.iv);
    expect(first.ciphertext).not.toBe(second.ciphertext);
    expect(first.keyVersion).toBe(1);
  });

  it('refuses to open a ciphertext moved to another workspace', () => {
    const encrypted = encryptSigningSecret(SECRET, KEY, 'ws_1');
    expect(() => decryptSigningSecret(encrypted, KEY, 'ws_2')).toThrow();
  });

  it('refuses to open with the wrong key or a tampered ciphertext', () => {
    const encrypted = encryptSigningSecret(SECRET, KEY, 'ws_1');
    expect(() =>
      decryptSigningSecret(encrypted, randomBytes(32), 'ws_1'),
    ).toThrow();

    const bytes = Buffer.from(encrypted.ciphertext, 'base64');
    bytes[0] ^= 0xff;
    expect(() =>
      decryptSigningSecret(
        { ...encrypted, ciphertext: bytes.toString('base64') },
        KEY,
        'ws_1',
      ),
    ).toThrow();
  });

  it('parses a base64 32-byte key and returns null when unset', () => {
    expect(parseWebhookSecretKey(undefined)).toBeNull();
    expect(parseWebhookSecretKey('   ')).toBeNull();
    expect(parseWebhookSecretKey(KEY.toString('base64'))!.equals(KEY)).toBe(
      true,
    );
  });

  it.each([
    ['too short', randomBytes(16).toString('base64')],
    ['not base64', '!!!not-base64-at-all!!!'],
    ['not canonical base64', nonCanonicalKey(KEY)],
  ])('rejects a key that is %s, without echoing it', (_label, raw) => {
    try {
      parseWebhookSecretKey(raw);
      throw new Error('expected parseWebhookSecretKey to throw');
    } catch (error) {
      expect((error as Error).message).toMatch(/exactly 32 bytes/);
      expect((error as Error).message).not.toContain(raw);
    }
  });
});
