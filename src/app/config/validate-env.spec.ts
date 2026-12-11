import { validateEnv } from './validate-env';

const TEST_WEBHOOK_KEY = Buffer.alloc(32, 7).toString('base64');

// Test-only keys: never funded, never used outside this spec.
const KEY_A = `0x${'a1'.repeat(32)}`;
const KEY_B = `0x${'b2'.repeat(32)}`;
const KEY_C = `0x${'c3'.repeat(32)}`;
const KEY_D = `0x${'d4'.repeat(32)}`;
const USDC_MAP = JSON.stringify({
  'eip155:84532:USDC': '0x036CbD53842c5426634e7929541eC2318f3dCF7e',
});

const V2_BASE = {
  BLOCKCHAIN_RPC_URL: 'https://sepolia.base.org',
  CHAIN_ID: '84532',
  AEGORA_DEPLOYMENT_MANIFEST_PATH: '/app/deployments/baseSepolia-84532.json',
};

const V2_PAYMENTS = {
  ...V2_BASE,
  PAYMENT_MANAGER_MODE: 'rpc-v2',
  PAYMENT_AUTHORIZER_PRIVATE_KEY: KEY_A,
  SETTLEMENT_SIGNER_PRIVATE_KEY: KEY_B,
  REGISTRAR_PRIVATE_KEY: KEY_D,
  AEGORA_ASSET_ADDRESS_MAP: USDC_MAP,
};

describe('validateEnv', () => {
  it('defaults the environment to development', () => {
    expect(validateEnv({}).NODE_ENV).toBe('development');
  });

  it('accepts a whole-number workspace limit from 1 to 9999', () => {
    expect(
      validateEnv({ WORKSPACE_LIMIT_PER_OWNER: '25' })
        .WORKSPACE_LIMIT_PER_OWNER,
    ).toBe('25');
  });

  it.each(['0', 'abc', '-3', '2.5', '10000'])(
    'rejects workspace limit %s',
    (value) => {
      expect(() => validateEnv({ WORKSPACE_LIMIT_PER_OWNER: value })).toThrow(
        /WORKSPACE_LIMIT_PER_OWNER/,
      );
    },
  );

  it('accepts rate limits from 1 to 100000, and blank as unset', () => {
    expect(() =>
      validateEnv({
        RATE_LIMIT_READS_PER_MINUTE: '100000',
        RATE_LIMIT_WRITES_PER_MINUTE: '1',
      }),
    ).not.toThrow();
    expect(() =>
      validateEnv({
        RATE_LIMIT_READS_PER_MINUTE: '',
        RATE_LIMIT_WRITES_PER_MINUTE: '',
      }),
    ).not.toThrow();
  });

  it.each([
    ['RATE_LIMIT_READS_PER_MINUTE', '0'],
    ['RATE_LIMIT_READS_PER_MINUTE', '100001'],
    ['RATE_LIMIT_WRITES_PER_MINUTE', '-1'],
    ['RATE_LIMIT_WRITES_PER_MINUTE', '2.5'],
    ['RATE_LIMIT_WRITES_PER_MINUTE', 'lots'],
  ])('rejects %s=%s', (name, value) => {
    expect(() => validateEnv({ [name]: value })).toThrow(
      new RegExp(`property ${name} has failed`),
    );
  });

  it('requires the financial runtime settings in production', () => {
    expect(() => validateEnv({ NODE_ENV: 'production' })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('requires JWT issuer and audience in production (no Bearer-dev)', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://aegora:aegora@localhost:5434/aegora',
        REDIS_URL: 'redis://localhost:6379',
      }),
    ).toThrow(/JWT_ISSUER/);
  });

  it('accepts a complete production env', () => {
    expect(
      validateEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://aegora:aegora@localhost:5434/aegora',
        REDIS_URL: 'redis://localhost:6379',
        JWT_ISSUER: 'https://issuer.example',
        JWT_AUDIENCE: 'aegora-api',
        WEBHOOK_SECRET_ENCRYPTION_KEY: TEST_WEBHOOK_KEY,
      }).NODE_ENV,
    ).toBe('production');
  });

  it('requires the webhook secret encryption key in production', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgresql://aegora:aegora@localhost:5434/aegora',
        REDIS_URL: 'redis://localhost:6379',
        JWT_ISSUER: 'https://issuer.example',
        JWT_AUDIENCE: 'aegora-api',
      }),
    ).toThrow(/WEBHOOK_SECRET_ENCRYPTION_KEY/);
  });

  it('accepts a base64 32-byte webhook secret encryption key', () => {
    expect(
      validateEnv({ WEBHOOK_SECRET_ENCRYPTION_KEY: TEST_WEBHOOK_KEY })
        .WEBHOOK_SECRET_ENCRYPTION_KEY,
    ).toBe(TEST_WEBHOOK_KEY);
  });

  it('rejects a webhook secret encryption key that is not 32 bytes, without echoing it', () => {
    const shortKey = Buffer.alloc(16, 9).toString('base64');
    try {
      validateEnv({ WEBHOOK_SECRET_ENCRYPTION_KEY: shortKey });
      throw new Error('expected validateEnv to throw');
    } catch (error) {
      expect((error as Error).message).toMatch(
        /WEBHOOK_SECRET_ENCRYPTION_KEY must be base64 for exactly 32 bytes/,
      );
      expect((error as Error).message).not.toContain(shortKey);
    }
  });

  it('keeps invite email disabled by default', () => {
    expect(validateEnv({}).INVITE_EMAIL_ADAPTER).toBe('disabled');
  });

  it('requires sender, API key, domain and console URL when invite email uses Mailgun', () => {
    expect(() => validateEnv({ INVITE_EMAIL_ADAPTER: 'mailgun' })).toThrow(
      /INVITE_EMAIL_FROM, MAILGUN_API_KEY, MAILGUN_DOMAIN, CONSOLE_BASE_URL/,
    );
    expect(() =>
      validateEnv({
        INVITE_EMAIL_ADAPTER: 'mailgun',
        INVITE_EMAIL_FROM: 'invites@mg.example.com',
        MAILGUN_API_KEY: 'key-test',
        MAILGUN_DOMAIN: 'mg.example.com',
        CONSOLE_BASE_URL: 'console.example.com',
      }),
    ).toThrow(/CONSOLE_BASE_URL must start with/);
    const env = validateEnv({
      INVITE_EMAIL_ADAPTER: 'mailgun',
      INVITE_EMAIL_FROM: 'invites@mg.example.com',
      MAILGUN_API_KEY: 'key-test',
      MAILGUN_DOMAIN: 'mg.example.com',
      CONSOLE_BASE_URL: 'https://console.example.com',
    });
    expect(env.INVITE_EMAIL_ADAPTER).toBe('mailgun');
    expect(env.MAILGUN_REGION).toBe('us');
  });

  it('rejects an unknown Mailgun region', () => {
    expect(() =>
      validateEnv({ INVITE_EMAIL_ADAPTER: 'mailgun', MAILGUN_REGION: 'apac' }),
    ).toThrow(/Invalid environment/);
  });

  it('does not echo the Mailgun API key in validation errors', () => {
    try {
      validateEnv({
        INVITE_EMAIL_ADAPTER: 'mailgun',
        MAILGUN_API_KEY: 'key-secret-value',
        INVITE_EMAIL_FROM: 'invites@mg.example.com',
        MAILGUN_DOMAIN: 'mg.example.com',
        CONSOLE_BASE_URL: 'ftp://nope',
      });
      throw new Error('expected validateEnv to throw');
    } catch (error) {
      expect((error as Error).message).not.toContain('key-secret-value');
    }
  });

  it('rejects an unknown invite email adapter', () => {
    expect(() => validateEnv({ INVITE_EMAIL_ADAPTER: 'smtp' })).toThrow(
      /Invalid environment/,
    );
  });

  it('rejects an unknown environment name', () => {
    expect(() => validateEnv({ NODE_ENV: 'staging' })).toThrow(
      /Invalid environment/,
    );
  });

  it.each(['rpc', 'rpc-v2'])(
    'rejects x402 with PAYMENT_MANAGER_MODE=%s, since the SpendVault is the payment',
    (mode) => {
      expect(() =>
        validateEnv({ PAYMENT_MANAGER_MODE: mode, PAYMENT_ADAPTER: 'x402' }),
      ).toThrow(
        `Invalid environment: PAYMENT_MANAGER_MODE=${mode} pays through the SpendVault and cannot be combined with PAYMENT_ADAPTER=x402`,
      );
    },
  );

  it('accepts rpc-v2 with the default stub adapter, which the SpendVault path ignores', () => {
    expect(() =>
      validateEnv({ ...V2_PAYMENTS, PAYMENT_ADAPTER: 'stub' }),
    ).not.toThrow();
  });

  describe('Protocol V2 on-chain modes', () => {
    it('accepts a complete rpc-v2 payment config', () => {
      expect(() =>
        validateEnv({ ...V2_PAYMENTS, AEGORA_V2_DEPLOYMENT_BLOCK: '1234' }),
      ).not.toThrow();
    });

    it('accepts a complete rpc-v2 payment and evidence config', () => {
      expect(() =>
        validateEnv({
          ...V2_PAYMENTS,
          EVIDENCE_ANCHOR_MODE: 'rpc-v2',
          EVIDENCE_ANCHOR_PRIVATE_KEY: KEY_C,
        }),
      ).not.toThrow();
    });

    it('names every missing setting for rpc-v2 payments', () => {
      expect(() => validateEnv({ PAYMENT_MANAGER_MODE: 'rpc-v2' })).toThrow(
        'Invalid environment: PAYMENT_MANAGER_MODE=rpc-v2 requires BLOCKCHAIN_RPC_URL, CHAIN_ID, AEGORA_DEPLOYMENT_MANIFEST_PATH, PAYMENT_AUTHORIZER_PRIVATE_KEY, SETTLEMENT_SIGNER_PRIVATE_KEY, REGISTRAR_PRIVATE_KEY, AEGORA_ASSET_ADDRESS_MAP',
      );
    });

    it('treats a blank setting as missing', () => {
      expect(() =>
        validateEnv({ ...V2_PAYMENTS, SETTLEMENT_SIGNER_PRIVATE_KEY: '  ' }),
      ).toThrow(/requires SETTLEMENT_SIGNER_PRIVATE_KEY$/);
    });

    describe('automatic vault funding', () => {
      const KEY_E = `0x${'e5'.repeat(32)}`;
      const AUTO_FUND = {
        ...V2_PAYMENTS,
        FUND_MANAGER_PRIVATE_KEY: KEY_E,
        AEGORA_V2_AUTO_FUND_MAX_BASE_UNITS: '10000000',
      };

      it('is accepted on Base Sepolia with a per-agent maximum', () => {
        expect(() => validateEnv(AUTO_FUND)).not.toThrow();
      });

      it('is refused on any chain other than Base Sepolia or Anvil', () => {
        expect(() => validateEnv({ ...AUTO_FUND, CHAIN_ID: '8453' })).toThrow(
          /allowed only on Base Sepolia \(84532\) or local Anvil \(31337\)/,
        );
      });

      it.each(['', '0', '-5', '1.5', 'ten'])(
        'requires a positive whole maximum, not %p',
        (max) => {
          expect(() =>
            validateEnv({
              ...AUTO_FUND,
              AEGORA_V2_AUTO_FUND_MAX_BASE_UNITS: max,
            }),
          ).toThrow(/requires AEGORA_V2_AUTO_FUND_MAX_BASE_UNITS/);
        },
      );

      it('requires its own key', () => {
        expect(() =>
          validateEnv({ ...AUTO_FUND, FUND_MANAGER_PRIVATE_KEY: KEY_D }),
        ).toThrow(
          'Invalid environment: REGISTRAR_PRIVATE_KEY and FUND_MANAGER_PRIVATE_KEY must be different keys',
        );
        expect(() =>
          validateEnv({ ...AUTO_FUND, FUND_MANAGER_PRIVATE_KEY: '0x1234' }),
        ).toThrow(
          /FUND_MANAGER_PRIVATE_KEY must be a 0x-prefixed 32-byte hex key/,
        );
      });
    });

    it('rejects a registrar key equal to another payment key', () => {
      expect(() =>
        validateEnv({ ...V2_PAYMENTS, REGISTRAR_PRIVATE_KEY: KEY_A }),
      ).toThrow(
        'Invalid environment: PAYMENT_AUTHORIZER_PRIVATE_KEY and REGISTRAR_PRIVATE_KEY must be different keys',
      );
    });

    it('rejects a registrar key equal to the evidence key', () => {
      expect(() =>
        validateEnv({
          ...V2_PAYMENTS,
          EVIDENCE_ANCHOR_MODE: 'rpc-v2',
          EVIDENCE_ANCHOR_PRIVATE_KEY: KEY_D,
        }),
      ).toThrow(
        'Invalid environment: REGISTRAR_PRIVATE_KEY and EVIDENCE_ANCHOR_PRIVATE_KEY must be different keys',
      );
    });

    it.each([
      ['not JSON', 'USDC=0xabc', 'must be a JSON object'],
      [
        'an array',
        '["0x036CbD53842c5426634e7929541eC2318f3dCF7e"]',
        'must be a JSON object',
      ],
      ['empty', '{}', 'must map at least one asset'],
      [
        'a bad address',
        '{"eip155:84532:USDC":"0x1234"}',
        'entry "eip155:84532:USDC" must be a 0x-prefixed 20-byte address',
      ],
    ])('rejects an asset address map that is %s', (_label, raw, detail) => {
      expect(() =>
        validateEnv({ ...V2_PAYMENTS, AEGORA_ASSET_ADDRESS_MAP: raw }),
      ).toThrow(`Invalid environment: AEGORA_ASSET_ADDRESS_MAP ${detail}`);
    });

    it('does not require the registrar key or asset map for evidence only', () => {
      expect(() =>
        validateEnv({
          ...V2_BASE,
          EVIDENCE_ANCHOR_MODE: 'rpc-v2',
          EVIDENCE_ANCHOR_PRIVATE_KEY: KEY_C,
        }),
      ).not.toThrow();
    });

    it('requires the evidence anchor key for rpc-v2 evidence', () => {
      expect(() =>
        validateEnv({ ...V2_BASE, EVIDENCE_ANCHOR_MODE: 'rpc-v2' }),
      ).toThrow(
        'Invalid environment: EVIDENCE_ANCHOR_MODE=rpc-v2 requires EVIDENCE_ANCHOR_PRIVATE_KEY',
      );
    });

    it('rejects CHAIN_ADAPTER=ethers, which reads a V1 manifest', () => {
      expect(() =>
        validateEnv({ ...V2_PAYMENTS, CHAIN_ADAPTER: 'ethers' }),
      ).toThrow(
        'Invalid environment: CHAIN_ADAPTER=ethers targets Protocol V1 and cannot be combined with PAYMENT_MANAGER_MODE=rpc-v2',
      );
    });

    it.each(['0', 'abc', '84532.5', '-1'])('rejects CHAIN_ID %s', (id) => {
      expect(() => validateEnv({ ...V2_PAYMENTS, CHAIN_ID: id })).toThrow(
        'Invalid environment: CHAIN_ID must be a positive integer',
      );
    });

    it.each(['-1', 'latest', '1.5'])(
      'rejects AEGORA_V2_DEPLOYMENT_BLOCK %s',
      (block) => {
        expect(() =>
          validateEnv({ ...V2_PAYMENTS, AEGORA_V2_DEPLOYMENT_BLOCK: block }),
        ).toThrow(
          'Invalid environment: AEGORA_V2_DEPLOYMENT_BLOCK must be a non-negative integer',
        );
      },
    );

    it('rejects a malformed key without echoing it', () => {
      const bad = '0xnot-a-key-secret-value';
      let message = '';
      try {
        validateEnv({ ...V2_PAYMENTS, PAYMENT_AUTHORIZER_PRIVATE_KEY: bad });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toBe(
        'Invalid environment: PAYMENT_AUTHORIZER_PRIVATE_KEY must be a 0x-prefixed 32-byte hex key',
      );
      expect(message).not.toContain(bad);
    });

    it('rejects one key for both payment roles, ignoring case', () => {
      expect(() =>
        validateEnv({
          ...V2_PAYMENTS,
          SETTLEMENT_SIGNER_PRIVATE_KEY: KEY_A.toUpperCase().replace(
            '0X',
            '0x',
          ),
        }),
      ).toThrow(
        'Invalid environment: PAYMENT_AUTHORIZER_PRIVATE_KEY and SETTLEMENT_SIGNER_PRIVATE_KEY must be different keys',
      );
    });

    it('rejects reusing a payment key for evidence anchoring', () => {
      expect(() =>
        validateEnv({
          ...V2_PAYMENTS,
          EVIDENCE_ANCHOR_MODE: 'rpc-v2',
          EVIDENCE_ANCHOR_PRIVATE_KEY: KEY_B,
        }),
      ).toThrow(
        'Invalid environment: SETTLEMENT_SIGNER_PRIVATE_KEY and EVIDENCE_ANCHOR_PRIVATE_KEY must be different keys',
      );
    });

    it('leaves the default off-chain modes alone', () => {
      expect(() =>
        validateEnv({
          PAYMENT_MANAGER_MODE: 'inprocess',
          EVIDENCE_ANCHOR_MODE: 'inprocess',
        }),
      ).not.toThrow();
    });
  });
});
