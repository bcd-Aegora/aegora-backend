import { readFileSync } from 'node:fs';
import { isAddress } from 'ethers';

export type ProtocolV2Contracts = {
  AegoraRegistry: string;
  AegoraEvidenceRegistry: string;
  AegoraPaymentManager: string;
  AegoraSpendVault: string;
  AegoraEscrowHook: string;
  Aegora7702Executor: string;
  AegoraPolicyModule: string;
  TimelockController?: string;
};

export type ProtocolV2Manifest = {
  schemaVersion: 2;
  chainId: number;
  networkName: string;
  deployer: string;
  deployedAt: number;
  contracts: ProtocolV2Contracts;
  roles: Record<string, Record<string, string>>;
};

const REQUIRED_CONTRACTS: ReadonlyArray<keyof ProtocolV2Contracts> = [
  'AegoraRegistry',
  'AegoraEvidenceRegistry',
  'AegoraPaymentManager',
  'AegoraSpendVault',
  'AegoraEscrowHook',
  'Aegora7702Executor',
  'AegoraPolicyModule',
];

function assertAddress(value: unknown, field: string): string {
  if (typeof value !== 'string' || !isAddress(value)) {
    throw new Error(`Invalid address for ${field}`);
  }
  return value;
}

function asRecord(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Expected object for ${field}`);
  }
  return value as Record<string, unknown>;
}

export function parseProtocolV2Manifest(raw: unknown): ProtocolV2Manifest {
  const obj = asRecord(raw, 'manifest');

  if (obj.schemaVersion !== 2) {
    throw new Error(
      `Unsupported manifest schemaVersion: ${String(obj.schemaVersion)} (expected 2)`,
    );
  }
  if (
    typeof obj.chainId !== 'number' ||
    !Number.isInteger(obj.chainId) ||
    obj.chainId <= 0
  ) {
    throw new Error(`Invalid chainId: ${String(obj.chainId)}`);
  }
  if (typeof obj.networkName !== 'string' || obj.networkName.trim() === '') {
    throw new Error('Invalid networkName');
  }
  const deployer = assertAddress(obj.deployer, 'deployer');
  if (typeof obj.deployedAt !== 'number' || !Number.isFinite(obj.deployedAt)) {
    throw new Error('Invalid deployedAt');
  }

  const rawContracts = asRecord(obj.contracts, 'contracts');
  const contracts = {} as Record<string, string>;
  for (const name of REQUIRED_CONTRACTS) {
    contracts[name] = assertAddress(rawContracts[name], `contracts.${name}`);
  }
  if (rawContracts.TimelockController !== undefined) {
    contracts.TimelockController = assertAddress(
      rawContracts.TimelockController,
      'contracts.TimelockController',
    );
  }

  const rawRoles = asRecord(obj.roles, 'roles');
  const roles: Record<string, Record<string, string>> = {};
  for (const [contractName, roleMap] of Object.entries(rawRoles)) {
    const parsedMap = asRecord(roleMap, `roles.${contractName}`);
    roles[contractName] = {};
    for (const [roleName, holder] of Object.entries(parsedMap)) {
      roles[contractName][roleName] = assertAddress(
        holder,
        `roles.${contractName}.${roleName}`,
      );
    }
  }

  return {
    schemaVersion: 2,
    chainId: obj.chainId,
    networkName: obj.networkName,
    deployer,
    deployedAt: obj.deployedAt,
    contracts: contracts as ProtocolV2Contracts,
    roles,
  };
}

export function loadProtocolV2Manifest(filePath: string): ProtocolV2Manifest {
  const content = readFileSync(filePath, 'utf8');
  return parseProtocolV2Manifest(JSON.parse(content));
}
