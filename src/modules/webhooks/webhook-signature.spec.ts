import {
  signWebhookPayload,
  verifyWebhookSignature,
  WEBHOOK_SIGNATURE_TOLERANCE_SECONDS,
} from './webhook-signature';

const SECRET = 'whsec_0123456789abcdef0123456789abcdef0123456789abcdef';
const BODY = '{"event":"payment.settled"}';
const NOW = 1_700_000_000;

describe('webhook signatures', () => {
  it('produces deterministic HMAC-SHA256 signatures', () => {
    const sig = signWebhookPayload(SECRET, String(NOW), BODY);
    expect(sig).toMatch(/^t=1700000000,v1=[a-f0-9]{64}$/);
    expect(signWebhookPayload(SECRET, String(NOW), BODY)).toBe(sig);
  });

  it('verifies a header signed with the same secret', () => {
    const header = signWebhookPayload(SECRET, String(NOW), BODY);
    expect(
      verifyWebhookSignature({
        secret: SECRET,
        header,
        body: BODY,
        nowSeconds: NOW,
      }),
    ).toBe(true);
  });

  it('rejects a tampered body', () => {
    const header = signWebhookPayload(SECRET, String(NOW), BODY);
    expect(
      verifyWebhookSignature({
        secret: SECRET,
        header,
        body: '{"event":"payment.settled","amount":"999"}',
        nowSeconds: NOW,
      }),
    ).toBe(false);
  });

  it('rejects a signature made with a different secret', () => {
    const header = signWebhookPayload('whsec_someoneelse', String(NOW), BODY);
    expect(
      verifyWebhookSignature({
        secret: SECRET,
        header,
        body: BODY,
        nowSeconds: NOW,
      }),
    ).toBe(false);
  });

  it('rejects timestamps outside the tolerance window in either direction', () => {
    const header = signWebhookPayload(SECRET, String(NOW), BODY);
    const tolerance = WEBHOOK_SIGNATURE_TOLERANCE_SECONDS;
    expect(
      verifyWebhookSignature({
        secret: SECRET,
        header,
        body: BODY,
        nowSeconds: NOW + tolerance + 1,
      }),
    ).toBe(false);
    expect(
      verifyWebhookSignature({
        secret: SECRET,
        header,
        body: BODY,
        nowSeconds: NOW - tolerance - 1,
      }),
    ).toBe(false);
    expect(
      verifyWebhookSignature({
        secret: SECRET,
        header,
        body: BODY,
        nowSeconds: NOW + tolerance,
      }),
    ).toBe(true);
  });

  it.each([
    '',
    'v1=abc',
    't=1700000000',
    't=abc,v1=' + 'a'.repeat(64),
    't=1700000000,v1=' + 'z'.repeat(64),
    't=1700000000,v1=' + 'a'.repeat(63),
  ])('rejects malformed header %j', (header) => {
    expect(
      verifyWebhookSignature({
        secret: SECRET,
        header,
        body: BODY,
        nowSeconds: NOW,
      }),
    ).toBe(false);
  });
});
