import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import {
  CurrentWorkspace,
  type WorkspaceContext,
} from '../identity/workspace-context';
import { CreatePolicyDto } from './dto/create-policy.dto';
import {
  PolicyReconciliationPreviewDto,
  PolicyReconciliationResponseDto,
  ReconcilePolicyDto,
} from './dto/policy-reconciliation.dto';
import { PolicyResponseDto, toPolicyResponse } from './dto/policy-response.dto';
import { PoliciesService } from './policies.service';

@ApiTags('policies')
@ApiBearerAuth()
@ApiSecurity('workspace-id')
@Controller()
export class PoliciesController {
  constructor(private readonly policiesService: PoliciesService) {}

  @Post('agents/:agentId/policies')
  @ApiOperation({
    summary: 'Create an immutable policy version for an agent',
  })
  @ApiCreatedResponse({ type: PolicyResponseDto })
  async create(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('agentId') agentId: string,
    @Body() body: CreatePolicyDto,
  ): Promise<PolicyResponseDto> {
    const policy = await this.policiesService.createVersion({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      agentId,
      rules: {
        dailyBudgetBaseUnits: body.rules.dailyBudgetBaseUnits,
        monthlyBudgetBaseUnits: body.rules.monthlyBudgetBaseUnits ?? null,
        perTransactionMaxBaseUnits: body.rules.perTransactionMaxBaseUnits,
        approvalThresholdBaseUnits: body.rules.approvalThresholdBaseUnits,
        allowedAssets: body.rules.allowedAssets,
        allowedNetworks: body.rules.allowedNetworks,
        providerAllowlist: body.rules.providerAllowlist ?? [],
        providerDenylist: body.rules.providerDenylist ?? [],
        allowedCategories: body.rules.allowedCategories ?? [],
        velocityLimitPerHour: body.rules.velocityLimitPerHour ?? null,
        activeFrom: body.rules.activeFrom ?? null,
        expiresAt: body.rules.expiresAt ?? null,
      },
    });
    return toPolicyResponse(policy);
  }

  @Get('agents/:agentId/policies')
  @ApiOperation({ summary: 'List policy versions for an agent (newest first)' })
  @ApiOkResponse({ type: PolicyResponseDto, isArray: true })
  async list(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('agentId') agentId: string,
  ): Promise<PolicyResponseDto[]> {
    const policies = await this.policiesService.listForAgent(
      workspace.workspaceId,
      workspace.userSubject,
      agentId,
    );
    return policies.map(toPolicyResponse);
  }

  @Get('policies/:id')
  @ApiOperation({ summary: 'Get one policy version by id' })
  @ApiOkResponse({ type: PolicyResponseDto })
  async get(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ): Promise<PolicyResponseDto> {
    const policy = await this.policiesService.getById(
      workspace.workspaceId,
      workspace.userSubject,
      id,
    );
    return toPolicyResponse(policy);
  }

  @Get('agents/:agentId/policies/reconciliation-preview')
  @ApiOperation({
    summary: 'Preview reconciliation of an agent policy with the Registry',
  })
  @ApiOkResponse({ type: PolicyReconciliationPreviewDto })
  async reconciliationPreview(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('agentId') agentId: string,
  ): Promise<PolicyReconciliationPreviewDto> {
    return this.policiesService.getReconciliationPreview({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      agentId,
    });
  }

  @Post('agents/:agentId/policies/reconcile')
  @ApiOperation({
    summary: 'Reconcile current policy spending limits without re-anchoring',
  })
  @ApiCreatedResponse({ type: PolicyReconciliationResponseDto })
  async reconcile(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('agentId') agentId: string,
    @Body() body: ReconcilePolicyDto,
  ): Promise<PolicyReconciliationResponseDto> {
    return this.policiesService.reconcileActivePolicy({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
      agentId,
      confirmation: {
        policyId: body.policyId,
        policyVersion: body.policyVersion,
        policyHash: body.policyHash,
      },
    });
  }
}
