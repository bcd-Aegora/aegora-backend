export const APPROVER_DIRECTORY = Symbol('APPROVER_DIRECTORY');

export type ApproverDirectory = {
  /** Emails of accepted members whose role may decide approvals. */
  approverEmails(workspaceId: string): Promise<string[]>;
};
