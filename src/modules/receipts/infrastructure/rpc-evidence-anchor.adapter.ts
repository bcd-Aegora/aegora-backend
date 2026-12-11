import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Contract, JsonRpcProvider, Wallet, isHexString } from 'ethers';
import { AEGORA_REGISTRY_ABI } from '../../../infrastructure/blockchain/abis/aegora-registry.abi';
import { toBytes32Id } from '../../../infrastructure/blockchain/payment-manager-encoding';
import { ReceiptAnchorStatuses } from '../domain/receipt-anchor-status';
import type {
  EvidenceAnchorPort,
  EvidenceAnchorResult,
} from '../ports/evidence-anchor.port';

export type RegistryEthersHandles = {
  registrar: {
    anchorEvidence(
      evidenceHash: string,
    ): Promise<{ hash: string; wait(): Promise<{ hash: string }> }>;
  };
  reader: {
    hasEvidence(evidenceHash: string): Promise<boolean>;
  };
};

/**
 * RPC-backed AegoraRegistry.anchorEvidence.
 * Missing config → UNANCHORED (no invented tx hash). Call failures → FAILED.
 */
@Injectable()
export class RpcEvidenceAnchorAdapter implements EvidenceAnchorPort {
  private handles: RegistryEthersHandles | null = null;
  private injectedHandles: RegistryEthersHandles | null = null;

  constructor(private readonly config: ConfigService) {}

  /** Test-only seam for mocked contract handles. */
  useHandles(handles: RegistryEthersHandles): void {
    this.injectedHandles = handles;
  }

  mode(): string {
    return 'rpc';
  }

  async anchor(receiptHash: string): Promise<EvidenceAnchorResult> {
    const evidenceHash = toEvidenceBytes32(receiptHash);
    let handles: RegistryEthersHandles;
    try {
      handles = await this.getHandles();
    } catch (err) {
      return {
        status: ReceiptAnchorStatuses.UNANCHORED,
        reference: null,
        detail: safeMessage(err, 'Registry RPC not configured'),
      };
    }

    try {
      const already = await handles.reader.hasEvidence(evidenceHash);
      if (already) {
        return {
          status: ReceiptAnchorStatuses.ANCHORED,
          reference: `registry:existing:${evidenceHash}`,
          detail: 'Evidence hash already present on registry',
        };
      }
      const tx = await handles.registrar.anchorEvidence(evidenceHash);
      const receipt = await tx.wait();
      const txHash = receipt?.hash ?? tx.hash;
      return {
        status: ReceiptAnchorStatuses.ANCHORED,
        reference: txHash,
        detail: null,
      };
    } catch (err) {
      return {
        status: ReceiptAnchorStatuses.FAILED,
        reference: null,
        detail: safeMessage(err, 'anchorEvidence failed'),
      };
    }
  }

  private async getHandles(): Promise<RegistryEthersHandles> {
    if (this.injectedHandles) {
      return this.injectedHandles;
    }
    if (this.handles) {
      return this.handles;
    }
    this.handles = createEthersHandles(this.config);
    return this.handles;
  }
}

function toEvidenceBytes32(receiptHash: string): string {
  const trimmed = receiptHash.trim();
  if (isHexString(trimmed, 32)) {
    return trimmed.toLowerCase();
  }
  if (/^[a-f0-9]{64}$/i.test(trimmed)) {
    return `0x${trimmed.toLowerCase()}`;
  }
  return toBytes32Id(trimmed);
}

function createEthersHandles(config: ConfigService): RegistryEthersHandles {
  const rpcUrl = required(config, 'BLOCKCHAIN_RPC_URL');
  const address = required(config, 'AEGORA_REGISTRY_ADDRESS');
  const registrarKey =
    config.get<string>('EVIDENCE_REGISTRAR_PRIVATE_KEY')?.trim() ||
    required(config, 'PAYMENT_AUTHORIZER_PRIVATE_KEY');

  const provider = new JsonRpcProvider(rpcUrl);
  const reader = new Contract(address, AEGORA_REGISTRY_ABI, provider);
  const wallet = new Wallet(registrarKey, provider);
  const registrar = new Contract(address, AEGORA_REGISTRY_ABI, wallet);

  return {
    reader: reader as unknown as RegistryEthersHandles['reader'],
    registrar: registrar as unknown as RegistryEthersHandles['registrar'],
  };
}

function required(config: ConfigService, key: string): string {
  const value = config.get<string>(key)?.trim();
  if (!value) {
    throw new Error(`missing ${key}`);
  }
  return value;
}

function safeMessage(err: unknown, fallback: string): string {
  const message = err instanceof Error ? err.message : String(err);
  const safe = message.replace(/0x[a-fA-F0-9]{64}/g, '0x[redacted]');
  return safe || fallback;
}
