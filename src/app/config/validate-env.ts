import { plainToInstance } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  validateSync,
} from 'class-validator';

/** Empty means unset (compose passes blank values through); otherwise 1-100000. */
const RATE_LIMIT_ENV_PATTERN = /^(|100000|[1-9][0-9]{0,4})$/;

class EnvironmentVariables {
  @IsIn(['development', 'test', 'production'])
  NODE_ENV: 'development' | 'test' | 'production' = 'development';

  @IsOptional()
  @IsString()
  PORT?: string;

  @IsOptional()
  @IsString()
  DATABASE_URL?: string;

  @IsOptional()
  @IsString()
  REDIS_URL?: string;

  @IsOptional()
  @IsString()
  JWT_ISSUER?: string;

  @IsOptional()
  @IsString()
  JWT_AUDIENCE?: string;

  @IsOptional()
  @IsString()
  LOG_LEVEL?: string;

  @IsIn(['disabled', 'fake', 'ethers'])
  CHAIN_ADAPTER: 'disabled' | 'fake' | 'ethers' = 'disabled';

  @IsOptional()
  @IsString()
  BLOCKCHAIN_RPC_URL?: string;

  @IsOptional()
  @IsString()
  CHAIN_ID?: string;

  @IsOptional()
  @IsString()
  AEGORA_DEPLOYMENT_MANIFEST_PATH?: string;

  @IsOptional()
  @IsString()
  OPERATOR_PRIVATE_KEY?: string;

  @IsOptional()
  @IsString()
  SETTLEMENT_SIGNER_PRIVATE_KEY?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  OTEL_ENABLED?: string;

  @IsIn(['disabled', 'mailgun'])
  INVITE_EMAIL_ADAPTER: 'disabled' | 'mailgun' = 'disabled';

  /** Emails approvers when a payment needs review. Shares the Mailgun settings. */
  @IsIn(['disabled', 'mailgun'])
  APPROVAL_EMAIL_ADAPTER: 'disabled' | 'mailgun' = 'disabled';

  @IsOptional()
  @IsString()
  INVITE_EMAIL_FROM?: string;

  @IsOptional()
  @IsIn(['us', 'eu'])
  MAILGUN_REGION: 'us' | 'eu' = 'us';

  @IsOptional()
  @IsString()
  MAILGUN_DOMAIN?: string;

  // Secret: never log or echo this value. Validation errors name keys only.
  @IsOptional()
  @IsString()
  MAILGUN_API_KEY?: string;

  @IsOptional()
  @IsString()
  CONSOLE_BASE_URL?: string;

  /** Base64 of 32 bytes. Encrypts webhook signing secrets at rest. Secret: never log. */
  @IsOptional()
  @IsString()
  WEBHOOK_SECRET_ENCRYPTION_KEY?: string;

  /** Authenticated GET/HEAD/OPTIONS per workspace per minute (1-100000). Unset means 600. */
  @IsOptional()
  @Matches(RATE_LIMIT_ENV_PATTERN, {
    message:
      'RATE_LIMIT_READS_PER_MINUTE must be a whole number from 1 to 100000',
  })
  RATE_LIMIT_READS_PER_MINUTE?: string;

  /** Other authenticated requests per workspace per minute (1-100000). Unset means 60. */
  @IsOptional()
  @Matches(RATE_LIMIT_ENV_PATTERN, {
    message:
      'RATE_LIMIT_WRITES_PER_MINUTE must be a whole number from 1 to 100000',
  })
  RATE_LIMIT_WRITES_PER_MINUTE?: string;

  /** Workspaces one person may own (1-9999). Unset means 10. */
  @IsOptional()
  @Matches(/^[1-9][0-9]{0,3}$/, {
    message: 'WORKSPACE_LIMIT_PER_OWNER must be a whole number from 1 to 9999',
  })
  WORKSPACE_LIMIT_PER_OWNER?: string;
}

const productionRequired = [
  'DATABASE_URL',
  'REDIS_URL',
  'JWT_ISSUER',
  'JWT_AUDIENCE',
  'WEBHOOK_SECRET_ENCRYPTION_KEY',
] as const;

export function validateEnv(config: Record<string, unknown>) {
  const source = {
    NODE_ENV: 'development',
    ...config,
  };
  const validated = plainToInstance(EnvironmentVariables, source, {
    enableImplicitConversion: false,
  });
  const errors = validateSync(validated, {
    skipMissingProperties: false,
    forbidUnknownValues: false,
  });

  if (errors.length > 0) {
    throw new Error(`Invalid environment: ${errors.toString()}`);
  }

  const webhookKey = validated.WEBHOOK_SECRET_ENCRYPTION_KEY?.trim();
  if (webhookKey) {
    const decoded = Buffer.from(webhookKey, 'base64');
    if (decoded.length !== 32 || decoded.toString('base64') !== webhookKey) {
      // Name the key only; never echo its value.
      throw new Error(
        'Invalid environment: WEBHOOK_SECRET_ENCRYPTION_KEY must be base64 for exactly 32 bytes',
      );
    }
  }

  const setting = (name: string) =>
    typeof config[name] === 'string' ? config[name].trim().toLowerCase() : '';
  const onChainManagerMode = setting('PAYMENT_MANAGER_MODE');

  if (
    (onChainManagerMode === 'rpc' || onChainManagerMode === 'rpc-v2') &&
    setting('PAYMENT_ADAPTER') === 'x402'
  ) {
    throw new Error(
      `Invalid environment: PAYMENT_MANAGER_MODE=${onChainManagerMode} pays through the SpendVault and cannot be combined with PAYMENT_ADAPTER=x402`,
    );
  }

  // Before the V1 ethers checks, so a V1/V2 mix reports the conflict itself
  // rather than the V1 keys it lacks.
  validateProtocolV2(config, {
    paymentsOnChain: onChainManagerMode === 'rpc-v2',
    evidenceOnChain: ['rpc-v2', 'rpc-v2-batch'].includes(
      setting('EVIDENCE_ANCHOR_MODE'),
    ),
    chainAdapter: validated.CHAIN_ADAPTER,
  });

  if (validated.CHAIN_ADAPTER === 'ethers') {
    if (validated.CHAIN_ID && !/^\d+$/.test(validated.CHAIN_ID)) {
      throw new Error(
        'Invalid environment: CHAIN_ID must be a positive integer',
      );
    }
    const missing = [
      ['BLOCKCHAIN_RPC_URL', validated.BLOCKCHAIN_RPC_URL],
      ['CHAIN_ID', validated.CHAIN_ID],
      [
        'AEGORA_DEPLOYMENT_MANIFEST_PATH',
        validated.AEGORA_DEPLOYMENT_MANIFEST_PATH,
      ],
      ['OPERATOR_PRIVATE_KEY', validated.OPERATOR_PRIVATE_KEY],
      [
        'SETTLEMENT_SIGNER_PRIVATE_KEY',
        validated.SETTLEMENT_SIGNER_PRIVATE_KEY,
      ],
    ]
      .filter(([, value]) => !value)
      .map(([name]) => name);
    if (missing.length > 0) {
      throw new Error(
        `Invalid environment: missing ethers chain config: ${missing.join(', ')}`,
      );
    }
    if (
      validated.OPERATOR_PRIVATE_KEY === validated.SETTLEMENT_SIGNER_PRIVATE_KEY
    ) {
      throw new Error(
        'Invalid environment: OPERATOR_PRIVATE_KEY and SETTLEMENT_SIGNER_PRIVATE_KEY must differ',
      );
    }
  }

  const mailgunUser = (
    ['INVITE_EMAIL_ADAPTER', 'APPROVAL_EMAIL_ADAPTER'] as const
  ).find((key) => validated[key] === 'mailgun');
  if (mailgunUser) {
    const missing = [
      ['INVITE_EMAIL_FROM', validated.INVITE_EMAIL_FROM],
      ['MAILGUN_API_KEY', validated.MAILGUN_API_KEY],
      ['MAILGUN_DOMAIN', validated.MAILGUN_DOMAIN],
      ['CONSOLE_BASE_URL', validated.CONSOLE_BASE_URL],
    ]
      .filter(([, value]) => !value?.trim())
      .map(([name]) => name);
    if (missing.length > 0) {
      throw new Error(
        `Invalid environment: ${mailgunUser}=mailgun requires ${missing.join(', ')}`,
      );
    }
    if (!/^https?:\/\//.test(validated.CONSOLE_BASE_URL!.trim())) {
      throw new Error(
        'Invalid environment: CONSOLE_BASE_URL must start with http:// or https://',
      );
    }
  }

  if (validated.NODE_ENV === 'production') {
    const missing = productionRequired.filter((key) => !validated[key]);
    if (missing.length > 0) {
      throw new Error(`Missing production environment: ${missing.join(', ')}`);
    }
  }

  return validated;
}

/**
 * Protocol V2 adapters connect lazily, so without this check a missing key would only surface
 * when the first payment or receipt reaches the chain. Fail at startup instead. Errors name
 * keys only, never values.
 */
function validateProtocolV2(
  config: Record<string, unknown>,
  modes: {
    paymentsOnChain: boolean;
    evidenceOnChain: boolean;
    chainAdapter: string;
  },
): void {
  if (!modes.paymentsOnChain && !modes.evidenceOnChain) return;

  const value = (name: string) =>
    typeof config[name] === 'string' ? config[name].trim() : '';
  const selected = [
    modes.paymentsOnChain ? 'PAYMENT_MANAGER_MODE=rpc-v2' : null,
    modes.evidenceOnChain ? 'EVIDENCE_ANCHOR_MODE=rpc-v2' : null,
  ]
    .filter(Boolean)
    .join(' and ');

  // CHAIN_ADAPTER=ethers reads a Protocol V1 manifest from the same
  // AEGORA_DEPLOYMENT_MANIFEST_PATH, so it cannot run against a V2 deployment.
  if (modes.chainAdapter === 'ethers') {
    throw new Error(
      `Invalid environment: CHAIN_ADAPTER=ethers targets Protocol V1 and cannot be combined with ${selected}`,
    );
  }

  const requiredKeys = [
    'BLOCKCHAIN_RPC_URL',
    'CHAIN_ID',
    'AEGORA_DEPLOYMENT_MANIFEST_PATH',
    ...(modes.paymentsOnChain
      ? [
          'PAYMENT_AUTHORIZER_PRIVATE_KEY',
          'SETTLEMENT_SIGNER_PRIVATE_KEY',
          // Registry sync (ADR-0017): V2 payments need agents, policies and
          // providers on chain, written by their own REGISTRAR_ROLE key.
          'REGISTRAR_PRIVATE_KEY',
          // Settlement and Registry sync must agree on each asset's address.
          'AEGORA_ASSET_ADDRESS_MAP',
        ]
      : []),
    ...(modes.evidenceOnChain ? ['EVIDENCE_ANCHOR_PRIVATE_KEY'] : []),
  ];
  const autoFund = modes.paymentsOnChain && value('FUND_MANAGER_PRIVATE_KEY');
  const missing = requiredKeys.filter((key) => !value(key));
  if (missing.length > 0) {
    throw new Error(
      `Invalid environment: ${selected} requires ${missing.join(', ')}`,
    );
  }

  if (!/^[1-9][0-9]*$/.test(value('CHAIN_ID'))) {
    throw new Error('Invalid environment: CHAIN_ID must be a positive integer');
  }
  const deploymentBlock = value('AEGORA_V2_DEPLOYMENT_BLOCK');
  if (deploymentBlock && !/^(0|[1-9][0-9]*)$/.test(deploymentBlock)) {
    throw new Error(
      'Invalid environment: AEGORA_V2_DEPLOYMENT_BLOCK must be a non-negative integer',
    );
  }

  if (modes.paymentsOnChain) {
    validateAssetAddressMap(value('AEGORA_ASSET_ADDRESS_MAP'));
  }

  // Optional automatic vault funding. FUND_MANAGER_ROLE can also withdraw
  // every agent's balance, so it is allowed on testnets only.
  if (autoFund) {
    if (!['84532', '31337'].includes(value('CHAIN_ID'))) {
      throw new Error(
        'Invalid environment: FUND_MANAGER_PRIVATE_KEY (automatic vault funding) is allowed only on Base Sepolia (84532) or local Anvil (31337)',
      );
    }
    if (!/^[1-9][0-9]*$/.test(value('AEGORA_V2_AUTO_FUND_MAX_BASE_UNITS'))) {
      throw new Error(
        'Invalid environment: FUND_MANAGER_PRIVATE_KEY requires AEGORA_V2_AUTO_FUND_MAX_BASE_UNITS, the most a single agent is topped up to (base units, e.g. 10000000 = 10 USDC)',
      );
    }
  }

  // Each on-chain role has its own key, as the V2 deploy requires. The adapters
  // check the derived addresses again once connected.
  const keyNames = [
    ...requiredKeys.filter((key) => key.endsWith('_PRIVATE_KEY')),
    ...(autoFund ? ['FUND_MANAGER_PRIVATE_KEY'] : []),
  ];
  for (const key of keyNames) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(value(key))) {
      throw new Error(
        `Invalid environment: ${key} must be a 0x-prefixed 32-byte hex key`,
      );
    }
  }
  for (let i = 0; i < keyNames.length; i++) {
    for (let j = i + 1; j < keyNames.length; j++) {
      if (
        value(keyNames[i]).toLowerCase() === value(keyNames[j]).toLowerCase()
      ) {
        throw new Error(
          `Invalid environment: ${keyNames[i]} and ${keyNames[j]} must be different keys`,
        );
      }
    }
  }
}

/**
 * The asset map is JSON such as {"eip155:84532:USDC":"0x036C..."}. Every value
 * must be an address: an entry that is silently dropped would leave its asset
 * without on-chain limits.
 */
function validateAssetAddressMap(raw: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      'Invalid environment: AEGORA_ASSET_ADDRESS_MAP must be a JSON object',
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(
      'Invalid environment: AEGORA_ASSET_ADDRESS_MAP must be a JSON object',
    );
  }
  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length === 0) {
    throw new Error(
      'Invalid environment: AEGORA_ASSET_ADDRESS_MAP must map at least one asset',
    );
  }
  for (const [key, address] of entries) {
    if (typeof address !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(address)) {
      throw new Error(
        `Invalid environment: AEGORA_ASSET_ADDRESS_MAP entry "${key}" must be a 0x-prefixed 20-byte address`,
      );
    }
  }
}
