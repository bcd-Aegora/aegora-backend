import { readFileSync } from 'node:fs';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Contract, JsonRpcProvider, getAddress } from 'ethers';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import { parseAddressMap } from '../../../infrastructure/blockchain/address-map';
import { paymentApprovalDomain } from '../../../infrastructure/blockchain/v2/payment-approval-typed-data';
import { REGISTRY_V2_ABI } from '../../../infrastructure/blockchain/v2/protocol-v2-abi';
import { toWorkspaceBytes32 } from '../../../infrastructure/blockchain/v2/v2-ids';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import type {
  ApprovalSigningContextPort,
  ApprovalSigningPaymentContext,
  OnChainApproverCheck,
} from '../ports/approval-signing.port';

type DeploymentManifest = {
  chainId: number;
  contracts: {
    AegoraRegistry: string;
    AegoraPaymentManager: string;
  };
};

@Injectable()
export class PrismaApprovalSigningAdapter implements ApprovalSigningContextPort {
  private manifestCache: DeploymentManifest | null = null;
  private providerCache: JsonRpcProvider | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  isRpcV2Mode(): boolean {
    return (
      (this.config.get<string>('PAYMENT_MANAGER_MODE') ?? '')
        .trim()
        .toLowerCase() === 'rpc-v2'
    );
  }

  async loadSigningContext(input: {
    approvalId: string;
    workspaceId: string;
  }): Promise<ApprovalSigningPaymentContext> {
    const approval = await this.prisma.approvalRequest.findFirst({
      where: { id: input.approvalId, workspaceId: input.workspaceId },
      include: { paymentRequest: true },
    });
    if (!approval) {
      throw new AppError(
        ErrorCodes.APPROVAL_NOT_FOUND,
        'Approval not found',
        404,
      );
    }

    const req = approval.paymentRequest;
    const payTo = req.payToSnapshot;
    if (!payTo) {
      throw new AppError(
        ErrorCodes.PAYMENT_PAYTO_UNRESOLVED,
        `Cannot build signing payload: payTo snapshot is missing for payment ${req.id}`,
        409,
      );
    }

    const assetMap = parseAddressMap(
      this.config.get<string>('AEGORA_ASSET_ADDRESS_MAP'),
    );
    const assetAddress =
      assetMap[`${req.network}:${req.asset}`] ??
      assetMap[`${req.network}:${req.asset}`.toLowerCase()] ??
      assetMap[req.asset] ??
      assetMap[req.asset.toLowerCase()];
    if (!assetAddress) {
      throw new AppError(
        ErrorCodes.PAYMENT_ASSET_UNRESOLVED,
        `Cannot build signing payload: no on-chain asset address configured for ${req.network}:${req.asset}`,
        409,
      );
    }

    const manifest = this.loadManifest();
    const chainId = Number(
      this.config.get<string>('CHAIN_ID') || manifest.chainId,
    );
    const domain = paymentApprovalDomain(
      chainId,
      manifest.contracts.AegoraPaymentManager,
    );

    return {
      paymentId: req.id,
      workspaceId: req.workspaceId,
      agentId: req.agentId,
      providerId: req.providerId,
      payTo: getAddress(payTo),
      assetAddress: getAddress(assetAddress),
      amountBaseUnits: req.amountBaseUnits,
      policyHash: approval.policyHash,
      policyVersion: approval.policyVersion,
      requestFingerprint: req.requestFingerprint,
      domain,
    };
  }

  async getCallerLinkedWallet(userSubject: string): Promise<string | null> {
    const wallet = await this.prisma.userWallet.findUnique({
      where: { userSubject },
      select: { address: true },
    });
    return wallet?.address ?? null;
  }

  async checkOnChainApprover(input: {
    workspaceId: string;
    approverAddress: string;
  }): Promise<OnChainApproverCheck> {
    const manifest = this.loadManifest();
    const provider = this.getProvider();
    const registry = new Contract(
      manifest.contracts.AegoraRegistry,
      REGISTRY_V2_ABI,
      provider,
    );
    const isActiveOnChain = Boolean(
      await registry.isWorkspaceApprover(
        toWorkspaceBytes32(input.workspaceId),
        getAddress(input.approverAddress),
      ),
    );
    if (isActiveOnChain) {
      return { isActiveOnChain: true, syncPending: false };
    }

    const latestJob = await this.prisma.chainSyncJob.findFirst({
      where: {
        workspaceId: input.workspaceId,
        entityType: 'APPROVER',
        entityId: getAddress(input.approverAddress),
        operation: 'SET_WORKSPACE_APPROVER',
        status: { in: ['PENDING', 'PROCESSING'] },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });

    return {
      isActiveOnChain: false,
      syncPending: latestJob !== null,
    };
  }

  private loadManifest(): DeploymentManifest {
    if (this.manifestCache) return this.manifestCache;
    const manifestPath = this.config
      .get<string>('AEGORA_DEPLOYMENT_MANIFEST_PATH')
      ?.trim();
    if (!manifestPath) {
      throw new AppError(
        ErrorCodes.INTERNAL_ERROR,
        'AEGORA_DEPLOYMENT_MANIFEST_PATH is not configured',
        500,
      );
    }
    const raw = readFileSync(manifestPath, 'utf8');
    this.manifestCache = JSON.parse(raw) as DeploymentManifest;
    return this.manifestCache;
  }

  private getProvider(): JsonRpcProvider {
    if (this.providerCache) return this.providerCache;
    const rpcUrl = this.config.get<string>('BLOCKCHAIN_RPC_URL')?.trim();
    if (!rpcUrl) {
      throw new AppError(
        ErrorCodes.INTERNAL_ERROR,
        'BLOCKCHAIN_RPC_URL is not configured',
        500,
      );
    }
    // Always set cacheTimeout: -1 (ADR-0017 lesson) to avoid stale RPC reads.
    this.providerCache = new JsonRpcProvider(rpcUrl, undefined, {
      cacheTimeout: -1,
    });
    return this.providerCache;
  }
}
