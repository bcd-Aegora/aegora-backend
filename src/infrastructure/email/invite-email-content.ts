import type { InviteEmail } from '../../modules/memberships/ports/invite-notifier.port';

const MAX_WORKSPACE_NAME = 80;

// The workspace name is owner-controlled. Strip control characters and cap the
// length so it cannot be used to inject lines/headers or dominate the message.
export function sanitizeWorkspaceName(name: string): string {
  const cleaned = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > MAX_WORKSPACE_NAME
    ? `${cleaned.slice(0, MAX_WORKSPACE_NAME - 1)}…`
    : cleaned;
}

// Fixed subject on purpose: never place user-controlled text in the subject,
// which would let a workspace owner craft phishing-style subject lines.
export const INVITE_SUBJECT = "You've been invited to a workspace on Aegora";

export function buildInviteText(
  invite: InviteEmail,
  signInUrl: string,
): string {
  const workspace = sanitizeWorkspaceName(invite.workspaceName);
  return [
    `You've been invited to join the workspace "${workspace}" on Aegora as ${invite.roleLabel}.`,
    '',
    `Sign in with this email address to accept: ${signInUrl}`,
    '',
    "If you weren't expecting this, you can ignore this message. No account is created until you sign in.",
  ].join('\n');
}
