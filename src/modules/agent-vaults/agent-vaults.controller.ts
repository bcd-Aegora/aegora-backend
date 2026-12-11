import { Controller, Get, Param } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import {
  CurrentWorkspace,
  type WorkspaceContext,
} from '../identity/workspace-context';
import { AgentVaultService } from './application/agent-vault.service';
import {
  AgentVaultResponseDto,
  toAgentVaultResponse,
} from './dto/agent-vault-response.dto';

@ApiTags('agents')
@ApiBearerAuth()
@ApiSecurity('workspace-id')
@Controller('agents')
export class AgentVaultsController {
  constructor(private readonly vaults: AgentVaultService) {}

  @Get(':id/vault')
  @ApiOperation({
    summary:
      "The agent's on-chain AegoraSpendVault next to its active budget: balance, daily limit, spent today, what one payment can move now, and issues that would make an allowed payment fail on chain. Advisory: preflight still decides. Read-only, cached 10s. Requires agents:read.",
  })
  @ApiOkResponse({ type: AgentVaultResponseDto })
  async get(
    @CurrentWorkspace() workspace: WorkspaceContext,
    @Param('id') id: string,
  ): Promise<AgentVaultResponseDto> {
    return toAgentVaultResponse(
      await this.vaults.view({
        workspaceId: workspace.workspaceId,
        userSubject: workspace.userSubject,
        agentId: id,
      }),
    );
  }
}
