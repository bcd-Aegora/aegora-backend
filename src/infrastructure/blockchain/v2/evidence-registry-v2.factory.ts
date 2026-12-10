import { Contract } from 'ethers';
import { ChainConfigError } from '../chain.errors';
import { EVIDENCE_REGISTRY_V2_ABI } from './protocol-v2-abi';
import {
  assertContractDeployed,
  connectProtocolV2,
  type ProtocolV2ConnectionConfig,
} from './protocol-v2-connection';
import { EvidenceRegistryV2Adapter } from './evidence-registry-v2.adapter';
import { ProtocolV2Writer } from './protocol-v2-writer';

/**
 * Builds a fail-closed evidence writer: the manifest, chain id, contract code and
 * EVIDENCE_ANCHOR_ROLE grant must all check out before any receipt can be anchored.
 */
export async function createEvidenceRegistryV2Adapter(
  config: ProtocolV2ConnectionConfig,
): Promise<EvidenceRegistryV2Adapter> {
  const connection = await connectProtocolV2(config);
  const address = connection.manifest.contracts.AegoraEvidenceRegistry;
  await assertContractDeployed(
    connection.provider,
    address,
    'AegoraEvidenceRegistry',
  );

  const contract = new Contract(
    address,
    EVIDENCE_REGISTRY_V2_ABI,
    connection.signer,
  );
  const role = (await contract.EVIDENCE_ANCHOR_ROLE()) as string;
  const signerAddress = await connection.signer.getAddress();
  if (!(await contract.hasRole(role, signerAddress))) {
    throw new ChainConfigError(
      'Evidence anchor signer does not hold EVIDENCE_ANCHOR_ROLE',
    );
  }

  return new EvidenceRegistryV2Adapter(
    contract,
    new ProtocolV2Writer({
      provider: connection.provider,
      signer: connection.signer,
      fromBlock: connection.fromBlock,
    }),
  );
}
