import { InMemoryIncidentAdapter } from './in-memory-incident.adapter';

describe('InMemoryIncidentAdapter', () => {
  it('matches workspace-wide and agent-scoped active incidents', async () => {
    const incidents = new InMemoryIncidentAdapter();
    await incidents.open({
      workspaceId: 'ws_1',
      agentId: 'agt_1',
      summary: 'Agent rail flaky',
      openedBySubject: 'ops-1',
    });
    expect(await incidents.hasActiveIncident('ws_1', 'agt_1')).toBe(true);
    expect(await incidents.hasActiveIncident('ws_1', 'agt_2')).toBe(false);

    const wide = await incidents.open({
      workspaceId: 'ws_1',
      summary: 'Workspace pause',
      openedBySubject: 'ops-1',
    });
    expect(await incidents.hasActiveIncident('ws_1', 'agt_2')).toBe(true);

    await incidents.clear(wide.id, 'ops-1');
    expect(await incidents.hasActiveIncident('ws_1', 'agt_2')).toBe(false);
    expect(await incidents.hasActiveIncident('ws_1', 'agt_1')).toBe(true);
  });
});
