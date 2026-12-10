import { Contract, ethers } from 'ethers';
import { ChainConfigError } from '../chain.errors';
import { PaymentManagerV2Adapter } from './payment-manager-v2.adapter';
import { PAYMENT_MANAGER_V2_ABI, SPEND_VAULT_V2_ABI } from './protocol-v2-abi';
import {
  assertContractDeployed,
  connectProtocolV2,
  type ProtocolV2ConnectionConfig,
} from './protocol-v2-connection';
import { ProtocolV2Writer } from './protocol-v2-writer';
import { SpendVaultV2Adapter } from './spend-vault-v2.adapter';

export type PaymentV2ConnectionConfig = Omit<
  ProtocolV2ConnectionConfig,
  'signerPrivateKey'
> & {
  /** Holds `AUTHORIZER_ROLE` on AegoraPaymentManager. Used only for `authorizeWithApprovers`. */
  authorizerPrivateKey: string;
  /** Holds `EXECUTOR_ROLE` on AegoraSpendVault. Used only for `executePayment`. */
  executorPrivateKey: string;
};

export type PaymentV2Adapters = {
  manager: PaymentManagerV2Adapter;
  vault: SpendVaultV2Adapter;
  latestBlockTimestamp(): Promise<bigint>;
};

/**
 * Builds the V2 payment writers. Each role has its own signer, nonce queue and key. Startup
 * fails closed unless the wiring matches the manifest: the vault points at this manager and
 * registry, the manager routes settlement to the vault, and each signer holds its role.
 */
export async function createPaymentV2Adapters(
  config: PaymentV2ConnectionConfig,
): Promise<PaymentV2Adapters> {
  const authorizer = await connectProtocolV2({
    ...config,
    signerPrivateKey: config.authorizerPrivateKey,
  });
  const executor = await connectProtocolV2({
    ...config,
    signerPrivateKey: config.executorPrivateKey,
  });
  const authorizerAddress = await authorizer.signer.getAddress();
  const executorAddress = await executor.signer.getAddress();
  if (authorizerAddress.toLowerCase() === executorAddress.toLowerCase()) {
    throw new ChainConfigError(
      'PAYMENT_AUTHORIZER_PRIVATE_KEY and SETTLEMENT_SIGNER_PRIVATE_KEY must be different keys',
    );
  }

  const { manifest, provider } = authorizer;
  const managerAddress = manifest.contracts.AegoraPaymentManager;
  const vaultAddress = manifest.contracts.AegoraSpendVault;
  const registryAddress = manifest.contracts.AegoraRegistry;
  await assertContractDeployed(
    provider,
    managerAddress,
    'AegoraPaymentManager',
  );
  await assertContractDeployed(provider, vaultAddress, 'AegoraSpendVault');

  // ethers types every method through a string index signature, so the wiring reads below only
  // type-check when the ABI-bound contract is narrowed to the typed read surface. The ABI is the
  // source of those names, and the wiring check verifies them on chain.
  const manager = new Contract(
    managerAddress,
    PAYMENT_MANAGER_V2_ABI,
    authorizer.signer,
  ) as Contract & PaymentV2WiringTarget['manager'];
  const vault = new Contract(
    vaultAddress,
    SPEND_VAULT_V2_ABI,
    executor.signer,
  ) as Contract & PaymentV2WiringTarget['vault'];

  await assertPaymentV2Wiring({
    manager,
    vault,
    managerAddress,
    vaultAddress,
    registryAddress,
    authorizerAddress,
    executorAddress,
  });

  return {
    manager: new PaymentManagerV2Adapter(
      manager,
      new ProtocolV2Writer({
        provider,
        signer: authorizer.signer,
        fromBlock: authorizer.fromBlock,
      }),
      { chainId: manifest.chainId },
    ),
    vault: new SpendVaultV2Adapter(
      vault,
      manager,
      new ProtocolV2Writer({
        provider: executor.provider,
        signer: executor.signer,
        fromBlock: executor.fromBlock,
      }),
    ),
    latestBlockTimestamp: async () => {
      const block = await provider.getBlock('latest');
      if (!block) {
        throw new Error('latest block unavailable');
      }
      return BigInt(block.timestamp);
    },
  };
}

/** The read calls the wiring check makes. A `Contract` satisfies this, and so does a test fake. */
export type PaymentV2WiringTarget = {
  manager: {
    registry(): Promise<string>;
    AUTHORIZER_ROLE(): Promise<string>;
    SETTLER_ROLE(): Promise<string>;
    hasRole(role: string, account: string): Promise<boolean>;
  };
  vault: {
    registry(): Promise<string>;
    paymentManager(): Promise<string>;
    EXECUTOR_ROLE(): Promise<string>;
    hasRole(role: string, account: string): Promise<boolean>;
  };
  managerAddress: string;
  vaultAddress: string;
  registryAddress: string;
  authorizerAddress: string;
  executorAddress: string;
};

/** Fails closed unless the deployed contracts are wired the way the manifest says. */
export async function assertPaymentV2Wiring(
  input: PaymentV2WiringTarget,
): Promise<void> {
  const sameAddr = (a: string, b: string) =>
    ethers.getAddress(a) === ethers.getAddress(b);

  if (!sameAddr(await input.manager.registry(), input.registryAddress)) {
    throw new ChainConfigError(
      'AegoraPaymentManager registry does not match the deployment manifest',
    );
  }
  if (!sameAddr(await input.vault.registry(), input.registryAddress)) {
    throw new ChainConfigError(
      'AegoraSpendVault registry does not match the deployment manifest',
    );
  }
  if (!sameAddr(await input.vault.paymentManager(), input.managerAddress)) {
    throw new ChainConfigError(
      'AegoraSpendVault paymentManager does not match the deployment manifest',
    );
  }

  const authorizerRole = await input.manager.AUTHORIZER_ROLE();
  if (!(await input.manager.hasRole(authorizerRole, input.authorizerAddress))) {
    throw new ChainConfigError(
      'PAYMENT_AUTHORIZER_PRIVATE_KEY does not hold AUTHORIZER_ROLE',
    );
  }
  const settlerRole = await input.manager.SETTLER_ROLE();
  if (!(await input.manager.hasRole(settlerRole, input.vaultAddress))) {
    throw new ChainConfigError(
      'AegoraSpendVault does not hold SETTLER_ROLE on AegoraPaymentManager',
    );
  }
  const executorRole = await input.vault.EXECUTOR_ROLE();
  if (!(await input.vault.hasRole(executorRole, input.executorAddress))) {
    throw new ChainConfigError(
      'SETTLEMENT_SIGNER_PRIVATE_KEY does not hold EXECUTOR_ROLE',
    );
  }
}
