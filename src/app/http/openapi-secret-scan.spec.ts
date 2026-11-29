import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Guards the checked-in OpenAPI export against accidental secret material.
 * Re-run after `npm run openapi:export` if schemas change.
 */
describe('openapi export secret scan', () => {
  it('does not embed private keys, passwords, or env-looking secrets', () => {
    const path = join(process.cwd(), 'openapi', 'openapi.json');
    const body = readFileSync(path, 'utf8');

    expect(body).not.toMatch(/0x[a-fA-F0-9]{64}/);
    expect(body).not.toMatch(/BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY/);
    expect(body).not.toMatch(/password\s*[:=]\s*["']?[^"'\s]{8,}/i);
    expect(body).not.toMatch(/sk_live_[a-zA-Z0-9]+/);
    expect(body).not.toMatch(/DATABASE_URL["']?\s*[:=]/);
    expect(body).not.toMatch(/PAYMENT_\w*PRIVATE_KEY/);
  });
});
