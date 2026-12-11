import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Contract, JsonRpcProvider, Wallet, type InterfaceAbi } from 'ethers';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { toPaymentBytes32 } from '../../../infrastructure/blockchain/chain-ids';
import { ReceiptAnchorStatuses } from '../domain/receipt-anchor-status';
import type {
  EvidenceAnchorPort,
  EvidenceAnchorResult,
} from '../ports/evidence-anchor.port';

type EvidenceRegistryHandles = {
  registrar: {
    anchorReceipt(
      paymentId: string,
      receiptHash: string,
    ): Promise<{ hash: string; wait(): Promise<{ hash: string }> }>;
  };
  reader: {
    getReceipt(paymentId: string): Promise<{
      receiptHash: string;
      anchoredAt: bigint;
    }>;
  };
};

/** RPC-backed AegoraEvidenceRegistry.anchorReceipt; missing configuration is reported as UNANCHORED. */
@Injectable()
export class RpcEvidenceAnchorAdapter implements EvidenceAnchorPort {
  private handles: EvidenceRegistryHandles | null = null;
  private injectedHandles: EvidenceRegistryHandles | null = null;

  constructor(private readonly config: ConfigService) {}

  useHandles(handles: EvidenceRegistryHandles): void {
    this.injectedHandles = handles;
  }

  mode(): string {
    return 'rpc';
  }

  async anchor(
    paymentId: string,
    receiptHash: string,
  ): Promise<EvidenceAnchorResult> {
    const paymentKey = toPaymentBytes32(paymentId);
    const evidenceHash = toEvidenceBytes32(receiptHash);
    let handles: EvidenceRegistryHandles;
    try {
      handles = await this.getHandles();
    } catch (err) {
      return {
        status: ReceiptAnchorStatuses.UNANCHORED,
        reference: null,
        detail: safeMessage(err, 'Evidence Registry RPC not configured'),
      };
    }

    try {
      const existing = await handles.reader.getReceipt(paymentKey);
      if (BigInt(existing.anchoredAt) > 0n) {
        if (existing.receiptHash.toLowerCase() !== evidenceHash.toLowerCase()) {
          return {
            status: ReceiptAnchorStatuses.FAILED,
            reference: null,
            detail: 'Payment already has a different receipt hash anchored',
          };
        }
        return {
          status: ReceiptAnchorStatuses.ANCHORED,
          reference: `evidence-registry:existing:${paymentKey}`,
          detail: 'Receipt hash already anchored for this payment',
        };
      }

      const tx = await handles.registrar.anchorReceipt(
        paymentKey,
        evidenceHash,
      );
      const receipt = await tx.wait();
      return {
        status: ReceiptAnchorStatuses.ANCHORED,
        reference: receipt?.hash ?? tx.hash,
        detail: null,
      };
    } catch (err) {
      return {
        status: ReceiptAnchorStatuses.FAILED,
        reference: null,
        detail: safeMessage(err, 'anchorReceipt failed'),
      };
    }
  }

  private async getHandles(): Promise<EvidenceRegistryHandles> {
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
  if (/^(0x)?[a-f0-9]{64}$/i.test(trimmed)) {
    return `0x${trimmed.replace(/^0x/i, '').toLowerCase()}`;
  }
  throw new Error('Receipt hash must be exactly 32 bytes');
}

function createEthersHandles(config: ConfigService): EvidenceRegistryHandles {
  const rpcUrl = required(config, 'BLOCKCHAIN_RPC_URL');
  const address = evidenceRegistryAddress(config);
  const registrarKey = required(config, 'EVIDENCE_REGISTRAR_PRIVATE_KEY');
  const abi = JSON.parse(
    readFileSync(
      path.resolve(
        __dirname,
        '../../../infrastructure/blockchain/abi/AegoraEvidenceRegistry.abi.json',
      ),
      'utf8',
    ),
  ) as InterfaceAbi;

  const provider = new JsonRpcProvider(rpcUrl);
  const reader = new Contract(address, abi, provider);
  const wallet = new Wallet(registrarKey, provider);
  const registrar = new Contract(address, abi, wallet);

  return {
    reader: reader as unknown as EvidenceRegistryHandles['reader'],
    registrar: registrar as unknown as EvidenceRegistryHandles['registrar'],
  };
}

function evidenceRegistryAddress(config: ConfigService): string {
  const configured = config
    .get<string>('AEGORA_EVIDENCE_REGISTRY_ADDRESS')
    ?.trim();
  if (configured) {
    return configured;
  }
  const manifestPath = config
    .get<string>('AEGORA_DEPLOYMENT_MANIFEST_PATH')
    ?.trim();
  if (manifestPath) {
    const resolved = path.isAbsolute(manifestPath)
      ? manifestPath
      : path.resolve(process.cwd(), manifestPath);
    const manifest = JSON.parse(readFileSync(resolved, 'utf8')) as {
      contracts?: Record<string, string>;
    };
    const address = manifest.contracts?.AegoraEvidenceRegistry;
    if (address) {
      return address;
    }
  }
  throw new Error(
    'missing AEGORA_EVIDENCE_REGISTRY_ADDRESS or manifest contract address',
  );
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
