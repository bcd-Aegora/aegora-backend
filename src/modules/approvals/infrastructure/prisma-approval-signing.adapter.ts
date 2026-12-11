import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Contract, JsonRpcProvider, getAddress } from 'ethers';
import path from 'node:path';
import { AppError } from '../../../app/errors/app-error';
import { ErrorCodes } from '../../../app/errors/error-codes';
import {
  lookupAssetAddress,
  parseAddressMap,
} from '../../../infrastructure/blockchain/address-map';
import { paymentApprovalDomain } from '../../../infrastructure/blockchain/v2/payment-approval-typed-data';
import { REGISTRY_V2_ABI } from '../../../infrastructure/blockchain/v2/protocol-v2-abi';
import { toWorkspaceBytes32 } from '../../../infrastructure/blockchain/v2/v2-ids';
import {
  loadProtocolV2Manifest,
  type ProtocolV2Manifest,
} from '../../../infrastructure/blockchain/v2-manifest';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import {
  APPROVER_STATUS_READER,
  WALLET_REPOSITORY,
  type ApproverStatusReader,
  type WalletRepository,
} from '../../wallets/ports/wallet.repository';
import type {
  ApprovalSigningContextPort,
  ApprovalSigningPaymentContext,
  OnChainApproverCheck,
} from '../ports/approval-signing.port';

/**
 * Everything an approver's EIP-712 signature covers, read the way settlement reads it: the
 * payment request snapshot (payTo, fingerprint), the asset map, and the V2 deployment manifest.
 * Linked wallets come from the wallets module; approver status is read from the Registry itself.
 */
@Injectable()
export class PrismaApprovalSigningAdapter implements ApprovalSigningContextPort {
  private manifest: ProtocolV2Manifest | null = null;
  private provider: JsonRpcProvider | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Inject(WALLET_REPOSITORY) private readonly wallets: WalletRepository,
    @Inject(APPROVER_STATUS_READER)
    private readonly approverStatus: ApproverStatusReader,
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
    // The payment request belongs to preflight; read it as settlement's context reader does.
    const approval = await this.prisma.approvalRequest.findFirst({
      where: { id: input.approvalId, workspaceId: input.workspaceId },
      select: {
        policyHash: true,
        policyVersion: true,
        paymentRequest: {
          select: {
            id: true,
            workspaceId: true,
            agentId: true,
            providerId: true,
            payToSnapshot: true,
            asset: true,
            network: true,
            amountBaseUnits: true,
            requestFingerprint: true,
          },
        },
      },
    });
    if (!approval) {
      throw new AppError(
        ErrorCodes.APPROVAL_NOT_FOUND,
        'Approval not found',
        404,
      );
    }

    const req = approval.paymentRequest;
    if (!req.payToSnapshot) {
      throw new AppError(
        ErrorCodes.PAYMENT_PAYTO_UNRESOLVED,
        `Cannot build signing payload: payTo snapshot is missing for payment ${req.id}`,
        409,
      );
    }

    // The same lookup settlement's asset resolver uses, so both sides sign and send one address.
    const assetAddress = lookupAssetAddress(
      parseAddressMap(this.config.get<string>('AEGORA_ASSET_ADDRESS_MAP')),
      req.asset,
      req.network,
    );
    if (!assetAddress) {
      throw new AppError(
        ErrorCodes.PAYMENT_ASSET_UNRESOLVED,
        `Cannot build signing payload: no on-chain asset address configured for ${req.network}:${req.asset}`,
        409,
      );
    }

    const manifest = this.loadManifest();
    return {
      paymentId: req.id,
      workspaceId: req.workspaceId,
      agentId: req.agentId,
      providerId: req.providerId,
      payTo: getAddress(req.payToSnapshot),
      assetAddress: getAddress(assetAddress),
      amountBaseUnits: req.amountBaseUnits,
      policyHash: approval.policyHash,
      policyVersion: approval.policyVersion,
      requestFingerprint: req.requestFingerprint,
      domain: paymentApprovalDomain(
        manifest.chainId,
        manifest.contracts.AegoraPaymentManager,
      ),
    };
  }

  async getCallerLinkedWallet(userSubject: string): Promise<string | null> {
    return (await this.wallets.findByUserSubject(userSubject))?.address ?? null;
  }

  async checkOnChainApprover(input: {
    workspaceId: string;
    userSubject: string;
    approverAddress: string;
  }): Promise<OnChainApproverCheck> {
    const registry = new Contract(
      this.loadManifest().contracts.AegoraRegistry,
      REGISTRY_V2_ABI,
      this.getProvider(),
    );
    if (
      await registry.isWorkspaceApprover(
        toWorkspaceBytes32(input.workspaceId),
        getAddress(input.approverAddress),
      )
    ) {
      return { isActiveOnChain: true, syncPending: false };
    }
    // Only words the refusal: the on-chain read above is what decides.
    const status = await this.approverStatus.getApproverStatus({
      userSubject: input.userSubject,
      address: getAddress(input.approverAddress),
    });
    return { isActiveOnChain: false, syncPending: status === 'pending' };
  }

  /** The validated V2 manifest; refuses one for a different chain than CHAIN_ID. */
  private loadManifest(): ProtocolV2Manifest {
    if (this.manifest) return this.manifest;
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
    const manifest = loadProtocolV2Manifest(
      path.isAbsolute(manifestPath)
        ? manifestPath
        : path.resolve(process.cwd(), manifestPath),
    );
    if (manifest.chainId !== Number(this.config.get<string>('CHAIN_ID'))) {
      throw new AppError(
        ErrorCodes.INTERNAL_ERROR,
        'Deployment manifest chainId does not match CHAIN_ID',
        500,
      );
    }
    this.manifest = manifest;
    return manifest;
  }

  private getProvider(): JsonRpcProvider {
    if (this.provider) return this.provider;
    const rpcUrl = this.config.get<string>('BLOCKCHAIN_RPC_URL')?.trim();
    if (!rpcUrl) {
      throw new AppError(
        ErrorCodes.INTERNAL_ERROR,
        'BLOCKCHAIN_RPC_URL is not configured',
        500,
      );
    }
    // cacheTimeout -1: never answer a registry read from a stale cache (ADR-0017 lesson).
    this.provider = new JsonRpcProvider(rpcUrl, undefined, {
      cacheTimeout: -1,
    });
    return this.provider;
  }
}
