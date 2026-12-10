import {
  DEFAULT_WORKSPACE_LIMIT_PER_OWNER,
  parseWorkspaceLimit,
  workspaceLimitMessage,
} from './workspace-limit';

describe('workspace limit', () => {
  it('defaults to 10 when unset or invalid', () => {
    expect(DEFAULT_WORKSPACE_LIMIT_PER_OWNER).toBe(10);
    expect(parseWorkspaceLimit(undefined)).toBe(10);
    expect(parseWorkspaceLimit('abc')).toBe(10);
  });

  it('uses a configured value', () => {
    expect(parseWorkspaceLimit('25')).toBe(25);
  });

  it('pluralises the message', () => {
    expect(workspaceLimitMessage(10)).toBe(
      'You own 10 workspaces, the most allowed. Contact support to raise the limit.',
    );
  });
});
