import { Contract } from 'ethers';
import { ChainConfigError } from '../chain.errors';
import { REGISTRY_V2_ABI } from './protocol-v2-abi';
import {
  assertContractDeployed,
  connectProtocolV2,
  type ProtocolV2ConnectionConfig,
} from './protocol-v2-connection';
import { ProtocolV2Writer } from './protocol-v2-writer';
import { RegistryV2Adapter } from './registry-v2.adapter';

/**
 * Builds a fail-closed Registry writer for chain-sync (ADR-0017): the manifest,
 * chain id and contract code must check out, and the signer must hold
 * REGISTRAR_ROLE, before any agent, policy or provider is written.
 */
export async function createRegistryV2Adapter(
  config: ProtocolV2ConnectionConfig,
): Promise<RegistryV2Adapter> {
  const connection = await connectProtocolV2(config);
  const address = connection.manifest.contracts.AegoraRegistry;
  await assertContractDeployed(connection.provider, address, 'AegoraRegistry');

  const contract = new Contract(address, REGISTRY_V2_ABI, connection.signer);
  const role = (await contract.REGISTRAR_ROLE()) as string;
  const signerAddress = await connection.signer.getAddress();
  if (!(await contract.hasRole(role, signerAddress))) {
    throw new ChainConfigError(
      `Registrar signer ${signerAddress} does not hold REGISTRAR_ROLE on AegoraRegistry`,
    );
  }

  return new RegistryV2Adapter(
    contract,
    new ProtocolV2Writer({
      provider: connection.provider,
      signer: connection.signer,
      fromBlock: connection.fromBlock,
    }),
  );
}
