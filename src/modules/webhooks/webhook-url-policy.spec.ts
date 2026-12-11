import { ErrorCodes } from '../../app/errors/error-codes';
import {
  isBlockedAddress,
  parseWebhookUrl,
  type WebhookUrlPolicy,
} from './webhook-url-policy';

const PRODUCTION: WebhookUrlPolicy = { production: true };
const DEVELOPMENT: WebhookUrlPolicy = { production: false };

function rejectionOf(raw: string, policy: WebhookUrlPolicy) {
  try {
    parseWebhookUrl(raw, policy);
  } catch (error) {
    return error as { code: string; httpStatus: number; message: string };
  }
  return null;
}

describe('isBlockedAddress', () => {
  it.each([
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '198.18.0.1',
    '::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'ff02::1',
    '::ffff:10.0.0.1',
    '::ffff:8.8.8.8',
    '64:ff9b::a00:1',
    '2001:db8::1',
  ])('blocks non-public address %s', (address) => {
    expect(isBlockedAddress(address, { allowLoopback: false })).toBe(true);
    expect(isBlockedAddress(address, { allowLoopback: true })).toBe(true);
  });

  it.each(['127.0.0.1', '::1'])(
    'blocks loopback %s in production but allows it when loopback is allowed',
    (address) => {
      expect(isBlockedAddress(address, { allowLoopback: false })).toBe(true);
      expect(isBlockedAddress(address, { allowLoopback: true })).toBe(false);
    },
  );

  it.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111'])(
    'allows public address %s',
    (address) => {
      expect(isBlockedAddress(address, { allowLoopback: false })).toBe(false);
    },
  );

  it('blocks anything that is not an IP address', () => {
    expect(isBlockedAddress('example.com', { allowLoopback: true })).toBe(true);
  });
});

describe('parseWebhookUrl', () => {
  it('accepts an https public endpoint in production', () => {
    expect(
      parseWebhookUrl('https://hooks.example.com/aegora', PRODUCTION).hostname,
    ).toBe('hooks.example.com');
  });

  it('rejects http in production', () => {
    expect(
      rejectionOf('http://hooks.example.com/aegora', PRODUCTION),
    ).toMatchObject({ code: ErrorCodes.VALIDATION_ERROR, httpStatus: 400 });
  });

  it('allows http and loopback outside production for local receivers', () => {
    expect(() =>
      parseWebhookUrl('http://localhost:4010/hook', DEVELOPMENT),
    ).not.toThrow();
    expect(() =>
      parseWebhookUrl('http://127.0.0.1:4010/hook', DEVELOPMENT),
    ).not.toThrow();
  });

  it.each([
    ['https://127.0.0.1/hook', PRODUCTION],
    ['https://localhost/hook', PRODUCTION],
    ['https://api.localhost/hook', PRODUCTION],
    ['https://10.0.0.5/hook', PRODUCTION],
    ['https://169.254.169.254/latest/meta-data', PRODUCTION],
    ['https://[::1]/hook', PRODUCTION],
    ['https://[fd00::5]/hook', PRODUCTION],
    ['https://[::ffff:10.0.0.5]/hook', PRODUCTION],
    ['http://10.0.0.5/hook', DEVELOPMENT],
    ['http://169.254.169.254/hook', DEVELOPMENT],
    // WHATWG URL normalizes these to 127.0.0.1, so they must be caught too.
    ['https://2130706433/hook', PRODUCTION],
    ['https://0x7f000001/hook', PRODUCTION],
  ])('rejects internal target %s', (raw, policy) => {
    expect(rejectionOf(raw, policy)).toMatchObject({
      code: ErrorCodes.VALIDATION_ERROR,
      httpStatus: 400,
    });
  });

  it.each([
    'ftp://hooks.example.com/x',
    'file:///etc/passwd',
    'gopher://hooks.example.com/',
    'not a url',
    'https://user:pass@hooks.example.com/x',
  ])('rejects %s', (raw) => {
    expect(rejectionOf(raw, DEVELOPMENT)).toMatchObject({
      code: ErrorCodes.VALIDATION_ERROR,
    });
  });

  it('never echoes the URL in the error message', () => {
    const secretPath = 'https://10.0.0.5/tok_very_secret_path';
    const rejection = rejectionOf(secretPath, PRODUCTION);
    expect(rejection?.message).not.toContain('tok_very_secret_path');
  });
});
