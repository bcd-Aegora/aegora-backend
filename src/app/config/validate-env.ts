import { plainToInstance } from 'class-transformer';
import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  validateSync,
} from 'class-validator';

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
  PAYMENT_AUTHORIZER_PRIVATE_KEY?: string;

  @IsOptional()
  @IsString()
  SETTLEMENT_SIGNER_PRIVATE_KEY?: string;

  @IsOptional()
  @IsIn(['true', 'false'])
  OTEL_ENABLED?: string;

  @IsIn(['disabled', 'ses', 'mailgun'])
  INVITE_EMAIL_ADAPTER: 'disabled' | 'ses' | 'mailgun' = 'disabled';

  @IsOptional()
  @IsString()
  INVITE_EMAIL_FROM?: string;

  @IsOptional()
  @IsString()
  AWS_REGION?: string;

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
    if (
      validated.PAYMENT_AUTHORIZER_PRIVATE_KEY &&
      (validated.PAYMENT_AUTHORIZER_PRIVATE_KEY ===
        validated.OPERATOR_PRIVATE_KEY ||
        validated.PAYMENT_AUTHORIZER_PRIVATE_KEY ===
          validated.SETTLEMENT_SIGNER_PRIVATE_KEY)
    ) {
      throw new Error(
        'Invalid environment: PAYMENT_AUTHORIZER_PRIVATE_KEY must differ from OPERATOR_PRIVATE_KEY and SETTLEMENT_SIGNER_PRIVATE_KEY',
      );
    }
  }

  if (validated.INVITE_EMAIL_ADAPTER === 'ses') {
    const missing = [
      ['INVITE_EMAIL_FROM', validated.INVITE_EMAIL_FROM],
      ['AWS_REGION', validated.AWS_REGION],
      ['CONSOLE_BASE_URL', validated.CONSOLE_BASE_URL],
    ]
      .filter(([, value]) => !value?.trim())
      .map(([name]) => name);
    if (missing.length > 0) {
      throw new Error(
        `Invalid environment: INVITE_EMAIL_ADAPTER=ses requires ${missing.join(', ')}`,
      );
    }
  }

  if (validated.INVITE_EMAIL_ADAPTER === 'mailgun') {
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
        `Invalid environment: INVITE_EMAIL_ADAPTER=mailgun requires ${missing.join(', ')}`,
      );
    }
  }

  if (
    (validated.INVITE_EMAIL_ADAPTER === 'ses' ||
      validated.INVITE_EMAIL_ADAPTER === 'mailgun') &&
    !/^https?:\/\//.test(validated.CONSOLE_BASE_URL!.trim())
  ) {
    throw new Error(
      'Invalid environment: CONSOLE_BASE_URL must start with http:// or https://',
    );
  }

  const setting = (name: string) =>
    typeof config[name] === 'string' ? config[name].trim().toLowerCase() : '';
  if (
    setting('PAYMENT_MANAGER_MODE') === 'rpc' &&
    setting('PAYMENT_ADAPTER') === 'x402'
  ) {
    throw new Error(
      'Invalid environment: PAYMENT_MANAGER_MODE=rpc pays through the SpendVault and cannot be combined with PAYMENT_ADAPTER=x402',
    );
  }

  if (validated.NODE_ENV === 'production') {
    const missing = productionRequired.filter((key) => !validated[key]);
    if (missing.length > 0) {
      throw new Error(`Missing production environment: ${missing.join(', ')}`);
    }
  }

  return validated;
}
