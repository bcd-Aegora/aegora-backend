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

/**
 * Console sign-in link for invite emails. `next` lands the invitee in the
 * console's Invite-first mode, so a mismatched sign-in shows "no invite found"
 * instead of nudging them to create their own workspace. Must stay in step with
 * the console's copy-message link (aegora-frontend `inviteSignInUrl`).
 */
export function inviteSignInUrl(consoleBaseUrl: string): string {
  const url = new URL(`${consoleBaseUrl.trim().replace(/\/+$/, '')}/login`);
  url.searchParams.set('next', '/overview?invited=1');
  return url.toString();
}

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

/** File name and content id of the inline Aeri logo the HTML email references. */
export const INVITE_LOGO_FILENAME = 'aegora-logo.png';

/** Escape text for HTML element content and double- or single-quoted attributes. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Brand tokens (aegora-frontend globals.css / DESIGN.md; same values as the
// Auth0 Universal Login theme). Email clients ignore CSS variables, so the
// hex values are inlined below.
const BRAND = {
  ice: '#E5EFFF', // page wash
  pearl: '#F5F8FF', // soft panel
  rim: '#D7E2F5', // card border
  ink: '#121F5C', // headings and body text
  muted: '#526492', // secondary text
  indigo: '#192B78', // primary action
  onIndigo: '#FFFFFF',
  lilacSoft: '#ECE5FF', // role chip
} as const;

const FONT_STACK =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/**
 * Branded HTML invite. Table layout with inline styles, because email clients
 * ignore most stylesheets. Every dynamic value is escaped: the workspace name is
 * owner-controlled, so unescaped it could inject markup or links into a
 * message sent under Aegora's name. The subject stays fixed (INVITE_SUBJECT).
 */
export function buildInviteHtml(
  invite: InviteEmail,
  signInUrl: string,
): string {
  const workspace = escapeHtml(sanitizeWorkspaceName(invite.workspaceName));
  const role = escapeHtml(invite.roleLabel);
  const email = escapeHtml(invite.to);
  const href = escapeHtml(signInUrl);
  const preheader = `Join ${workspace} on Aegora as ${role}.`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light">
<title>You've been invited to a workspace on Aegora</title>
</head>
<body style="margin:0;padding:0;background-color:${BRAND.ice};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${BRAND.ice};font-size:1px;line-height:1px;">${preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${BRAND.ice};">
<tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">

<tr><td align="center" style="padding:0 0 24px 0;">
<img src="cid:${INVITE_LOGO_FILENAME}" width="72" height="72" alt="Aegora" style="display:block;border:0;outline:none;width:72px;height:72px;">
<div style="font-family:${FONT_STACK};font-size:20px;line-height:28px;font-weight:700;letter-spacing:-0.2px;color:${BRAND.ink};padding-top:8px;">Aegora</div>
</td></tr>

<tr><td style="background-color:#FFFFFF;border:1px solid ${BRAND.rim};border-radius:16px;padding:40px 40px 32px 40px;font-family:${FONT_STACK};">
<p style="margin:0 0 8px 0;font-size:13px;line-height:20px;font-weight:600;letter-spacing:0.6px;text-transform:uppercase;color:${BRAND.muted};">Workspace invitation</p>
<h1 style="margin:0 0 16px 0;font-size:24px;line-height:32px;font-weight:700;color:${BRAND.ink};">You're invited to join ${workspace}</h1>
<p style="margin:0 0 24px 0;font-size:16px;line-height:24px;color:${BRAND.ink};">A workspace owner added you to <strong>${workspace}</strong> on Aegora, the governed-payments console for AI agents.</p>

<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 28px 0;">
<tr>
<td style="font-size:14px;line-height:20px;color:${BRAND.muted};padding-right:8px;">Your role</td>
<td style="background-color:${BRAND.lilacSoft};border-radius:999px;padding:4px 12px;font-size:14px;line-height:20px;font-weight:600;color:${BRAND.indigo};">${role}</td>
</tr>
</table>

<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 28px 0;">
<tr><td align="center" bgcolor="${BRAND.indigo}" style="border-radius:10px;background-color:${BRAND.indigo};">
<a href="${href}" target="_blank" rel="noopener" style="display:inline-block;padding:14px 28px;font-family:${FONT_STACK};font-size:16px;line-height:20px;font-weight:600;color:${BRAND.onIndigo};text-decoration:none;border-radius:10px;">Accept invite</a>
</td></tr>
</table>

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px 0;">
<tr><td style="background-color:${BRAND.pearl};border-radius:10px;padding:14px 16px;font-size:14px;line-height:20px;color:${BRAND.ink};">
Sign in as <strong>${email}</strong>. The invite is linked to this address, and it activates once your email is verified.
</td></tr>
</table>

<p style="margin:0 0 4px 0;font-size:13px;line-height:20px;color:${BRAND.muted};">Button not working? Paste this link into your browser:</p>
<p style="margin:0;font-size:13px;line-height:20px;word-break:break-all;"><a href="${href}" target="_blank" rel="noopener" style="color:${BRAND.indigo};text-decoration:underline;">${href}</a></p>
</td></tr>

<tr><td align="center" style="padding:24px 24px 0 24px;font-family:${FONT_STACK};font-size:12px;line-height:18px;color:${BRAND.muted};">
If you weren't expecting this invitation, you can safely ignore this email. No account is created until you sign in.<br><br>
<strong style="color:${BRAND.ink};">Aegora</strong> &middot; Autonomy, without losing control
</td></tr>

</table>
</td></tr>
</table>
</body>
</html>`;
}
