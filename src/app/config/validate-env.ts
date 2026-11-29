import { plainToInstance } from 'class-transformer';
import { IsIn, IsOptional, IsString, validateSync } from 'class-validator';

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
