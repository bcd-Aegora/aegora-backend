import { Module } from '@nestjs/common';
import { AgentsModule } from '../agents/agents.module';
import { PoliciesModule } from '../policies/policies.module';
import { AgentVaultsController } from './agent-vaults.controller';
import { AgentVaultService } from './application/agent-vault.service';
import { RpcAgentVaultReader } from './infrastructure/rpc-agent-vault.reader';
import { AGENT_VAULT_READER } from './ports/agent-vault.reader';

/** Read-only view of each agent's on-chain spend vault (advisory; never decides a payment). */
@Module({
  imports: [AgentsModule, PoliciesModule],
  controllers: [AgentVaultsController],
  providers: [
    AgentVaultService,
    { provide: AGENT_VAULT_READER, useClass: RpcAgentVaultReader },
  ],
})
export class AgentVaultsModule {}
