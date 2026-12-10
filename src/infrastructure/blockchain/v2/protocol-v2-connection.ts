import { JsonRpcProvider, Wallet, type Signer } from 'ethers';
import path from 'node:path';
import { ChainConfigError } from '../chain.errors';
import {
  loadProtocolV2Manifest,
  type ProtocolV2Manifest,
} from '../v2-manifest';

export type ProtocolV2ConnectionConfig = {
  rpcUrl: string;
  expectedChainId: number;
  manifestPath: string;
  /** Signer for the single role this connection is used for; never shared across roles. */
  signerPrivateKey?: string;
  /** Optional KMS/HSM-backed Signer (e.g. KmsEthersSigner). Preferred over raw private keys in production. */
  signer?: Signer;
  fromBlock: number;
};

export type ProtocolV2Connection = {
  provider: JsonRpcProvider;
  signer: Signer;
  manifest: ProtocolV2Manifest;
  fromBlock: number;
};

/**
 * Fail-closed bootstrap for a Protocol V2 deployment:
 * manifest must be schemaVersion 2 and match CHAIN_ID, the RPC must report the same chain,
 * and the signer key must parse. Checks that need the network run after the local checks.
 */
export async function connectProtocolV2(
  config: ProtocolV2ConnectionConfig,
): Promise<ProtocolV2Connection> {
  if (
    !Number.isInteger(config.expectedChainId) ||
    config.expectedChainId <= 0
  ) {
    throw new ChainConfigError('CHAIN_ID must be a positive integer');
  }
  if (!Number.isInteger(config.fromBlock) || config.fromBlock < 0) {
    throw new ChainConfigError(
      'AEGORA_V2_DEPLOYMENT_BLOCK must be a non-negative integer',
    );
  }

  const manifestFile = path.isAbsolute(config.manifestPath)
    ? config.manifestPath
    : path.resolve(process.cwd(), config.manifestPath);
  let manifest: ProtocolV2Manifest;
  try {
    manifest = loadProtocolV2Manifest(manifestFile);
  } catch (err) {
    throw new ChainConfigError(
      `Protocol V2 manifest is invalid: ${err instanceof Error ? err.message : 'unknown error'}`,
    );
  }
  if (manifest.chainId !== config.expectedChainId) {
    throw new ChainConfigError('Manifest chainId does not match CHAIN_ID');
  }

  const provider = new JsonRpcProvider(config.rpcUrl, undefined, {
    cacheTimeout: -1,
  });
  let signer: Signer;
  if (config.signer) {
    signer = config.signer.connect(provider);
  } else if (config.signerPrivateKey) {
    try {
      signer = new Wallet(config.signerPrivateKey, provider);
    } catch {
      throw new ChainConfigError('Signer private key is invalid');
    }
  } else {
    throw new ChainConfigError(
      'Either a KMS/HSM signer or signerPrivateKey is required',
    );
  }

  const network = await provider.getNetwork();
  if (Number(network.chainId) !== config.expectedChainId) {
    throw new ChainConfigError('RPC network chain id does not match CHAIN_ID');
  }

  return { provider, signer, manifest, fromBlock: config.fromBlock };
}

export async function assertContractDeployed(
  provider: JsonRpcProvider,
  address: string,
  name: string,
): Promise<void> {
  if ((await provider.getCode(address)) === '0x') {
    throw new ChainConfigError(`No contract code at ${name}`);
  }
}
