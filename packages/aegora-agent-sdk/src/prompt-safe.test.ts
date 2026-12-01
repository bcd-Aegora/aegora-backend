import assert from 'node:assert/strict';
import test from 'node:test';
import { safeForPrompt } from './prompt-safe';

test('safeForPrompt redacts bearer tokens in strings', () => {
  const out = safeForPrompt('Authorization: Bearer abc.def.ghi');
  assert.equal(out, 'Authorization: Bearer [REDACTED]');
});

test('safeForPrompt redacts private-key shaped fields', () => {
  const out = safeForPrompt({
    token: 'keep-looking',
    privateKey: '0x' + 'ab'.repeat(32),
    nested: { authorization: 'secret' },
  }) as Record<string, unknown>;
  assert.equal(out.token, 'keep-looking');
  assert.equal(out.privateKey, '[REDACTED]');
  assert.deepEqual(out.nested, { authorization: '[REDACTED]' });
});
