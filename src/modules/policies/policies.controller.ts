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
import { AllowApiKeys } from '../identity/allow-api-keys.decorator';
import { CreatePolicyDto } from './dto/create-policy.dto';
import { PolicyResponseDto, toPolicyResponse } from './dto/policy-response.dto';
import {
  SimulatePolicyDto,
  SimulatePolicyResponseDto,
} from './dto/simulate-policy.dto';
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
  @AllowApiKeys()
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

  @Post('policies/simulate')
  @ApiOperation({
    summary:
      'Dry-run draft policy rules against a sample payment request (no side effects)',
  })
  @ApiOkResponse({ type: SimulatePolicyResponseDto })
  async simulate(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Body() body: SimulatePolicyDto,
  ): Promise<SimulatePolicyResponseDto> {
    const result = await this.policiesService.simulate({
      workspaceId: workspace.workspaceId,
      userSubject: workspace.userSubject,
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
      request: {
        amountBaseUnits: body.request.amountBaseUnits,
        asset: body.request.asset,
        network: body.request.network,
        providerId: body.request.providerId,
        category: body.request.category ?? null,
      },
      spentTodayBaseUnits: body.spentTodayBaseUnits,
      spentMonthBaseUnits: body.spentMonthBaseUnits,
      requestsInLastHour: body.requestsInLastHour,
      providerVerified: body.providerVerified,
    });
    return {
      decision: result.decision,
      reasonCodes: result.reasonCodes,
      policyHash: result.policyHash,
      evaluatedAt: result.evaluatedAt,
    };
  }

  @Get('policies/:id')
  @AllowApiKeys()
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
}
