import { AgentStatuses, canTransitionAgentStatus } from './agent-status';

describe('canTransitionAgentStatus', () => {
  it('allows pause and revoke from active', () => {
    expect(
      canTransitionAgentStatus(AgentStatuses.ACTIVE, AgentStatuses.PAUSED),
    ).toBe(true);
    expect(
      canTransitionAgentStatus(AgentStatuses.ACTIVE, AgentStatuses.REVOKED),
    ).toBe(true);
  });

  it('allows resume and revoke from paused', () => {
    expect(
      canTransitionAgentStatus(AgentStatuses.PAUSED, AgentStatuses.ACTIVE),
    ).toBe(true);
    expect(
      canTransitionAgentStatus(AgentStatuses.PAUSED, AgentStatuses.REVOKED),
    ).toBe(true);
  });

  it('treats revoked as terminal', () => {
    expect(
      canTransitionAgentStatus(AgentStatuses.REVOKED, AgentStatuses.ACTIVE),
    ).toBe(false);
    expect(
      canTransitionAgentStatus(AgentStatuses.REVOKED, AgentStatuses.PAUSED),
    ).toBe(false);
  });
});
