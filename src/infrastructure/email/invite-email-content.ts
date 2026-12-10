import type { InviteEmail } from '../../modules/memberships/ports/invite-notifier.port';
import { AEGORA_LOGO_HEIGHT, AEGORA_LOGO_WIDTH } from './aegora-logo-email';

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
    invite.roleSummary,
    '',
    `Sign in with this email address to accept: ${signInUrl}`,
    '',
    'What happens next:',
    `1. Open the link and sign in as ${invite.to}.`,
    '2. If asked, verify your email address. The invite activates once it is verified.',
    `3. "${workspace}" opens in your Aegora console.`,
    '',
    "If you weren't expecting this, you can ignore this message. No account is created until you sign in.",
  ].join('\n');
}

/** File name and content id of the inline logo lockup the HTML email references. */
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
  periwinkle: '#B3C6FB', // accent bar fallback
} as const;

// Accent bar: the same periwinkle -> lilac -> cyan family as the wordmark ribbon.
const ACCENT_GRADIENT =
  'linear-gradient(90deg,#849EEA 0%,#BD8EF0 55%,#A4E8F6 100%)';

const FONT_STACK =
  "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

function capitalise(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** One numbered "what happens next" row. `html` must already be escaped. */
function step(n: number, html: string): string {
  return `<tr>
<td valign="top" width="28" style="padding:0 12px 12px 0;"><div style="width:24px;height:24px;border-radius:12px;background-color:${BRAND.ice};color:${BRAND.indigo};font-family:${FONT_STACK};font-size:12px;line-height:24px;font-weight:700;text-align:center;">${n}</div></td>
<td valign="top" style="padding:2px 0 12px 0;font-family:${FONT_STACK};font-size:14px;line-height:20px;color:${BRAND.ink};">${html}</td>
</tr>`;
}

/**
 * Branded HTML invite. Table layout with inline styles, because email clients
 * ignore most stylesheets. Every dynamic value is escaped: the workspace name is
 * owner-controlled, so unescaped it could inject markup or links into a
 * message sent under Aegora's name. The subject stays fixed (INVITE_SUBJECT).
 * The logo sits on the white card so it stays legible when a client darkens
 * the page background.
 */
export function buildInviteHtml(
  invite: InviteEmail,
  signInUrl: string,
): string {
  const workspace = escapeHtml(sanitizeWorkspaceName(invite.workspaceName));
  const role = escapeHtml(capitalise(invite.roleLabel));
  const roleSummary = escapeHtml(invite.roleSummary);
  const email = escapeHtml(invite.to);
  const href = escapeHtml(signInUrl);
  const preheader = `Join ${workspace} on Aegora as ${escapeHtml(invite.roleLabel)}. Accept to get started.`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light">
<title>You've been invited to a workspace on Aegora</title>
<style>
@media only screen and (max-width:480px){
  .card-pad{padding:28px 24px 24px 24px !important;}
  .cta-table{width:100% !important;}
  .cta-link{display:block !important;width:100% !important;box-sizing:border-box !important;text-align:center !important;}
  .h1{font-size:22px !important;line-height:30px !important;}
}
</style>
</head>
<body style="margin:0;padding:0;background-color:${BRAND.ice};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${BRAND.ice};font-size:1px;line-height:1px;">${preheader}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${BRAND.ice};">
<tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">

<tr><td style="background-color:#FFFFFF;border:1px solid ${BRAND.rim};border-radius:16px;overflow:hidden;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td height="4" bgcolor="${BRAND.periwinkle}" style="height:4px;line-height:4px;font-size:0;background-color:${BRAND.periwinkle};background-image:${ACCENT_GRADIENT};border-radius:16px 16px 0 0;">&nbsp;</td></tr>
<tr><td class="card-pad" style="padding:36px 40px 32px 40px;font-family:${FONT_STACK};">

<img src="cid:${INVITE_LOGO_FILENAME}" width="${AEGORA_LOGO_WIDTH}" height="${AEGORA_LOGO_HEIGHT}" alt="aegora" style="display:block;border:0;outline:none;width:${AEGORA_LOGO_WIDTH}px;height:${AEGORA_LOGO_HEIGHT}px;margin:0 0 28px 0;">

<p style="margin:0 0 8px 0;font-size:12px;line-height:18px;font-weight:700;letter-spacing:0.8px;text-transform:uppercase;color:${BRAND.muted};">Workspace invitation</p>
<h1 class="h1" style="margin:0 0 12px 0;font-size:26px;line-height:34px;font-weight:700;letter-spacing:-0.3px;color:${BRAND.ink};">Join ${workspace} on Aegora</h1>
<p style="margin:0 0 24px 0;font-size:16px;line-height:24px;color:${BRAND.ink};">You've been invited to <strong>${workspace}</strong>, a workspace on Aegora, the governed-payments console for AI agents.</p>

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 28px 0;">
<tr><td style="background-color:${BRAND.pearl};border:1px solid ${BRAND.rim};border-radius:12px;padding:16px 18px;font-family:${FONT_STACK};">
<p style="margin:0 0 8px 0;font-size:12px;line-height:16px;font-weight:700;letter-spacing:0.8px;text-transform:uppercase;color:${BRAND.muted};">Your role</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 8px 0;"><tr><td style="background-color:${BRAND.lilacSoft};border-radius:999px;padding:4px 12px;font-size:14px;line-height:20px;font-weight:600;color:${BRAND.indigo};">${role}</td></tr></table>
<p style="margin:0;font-size:14px;line-height:20px;color:${BRAND.muted};">${roleSummary}</p>
</td></tr>
</table>

<table class="cta-table" role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 32px 0;">
<tr><td class="cta-cell" align="center" bgcolor="${BRAND.indigo}" style="border-radius:10px;background-color:${BRAND.indigo};">
<a class="cta-link" href="${href}" target="_blank" rel="noopener" style="display:inline-block;padding:14px 32px;font-family:${FONT_STACK};font-size:16px;line-height:20px;font-weight:600;color:${BRAND.onIndigo};text-decoration:none;border-radius:10px;">Accept invite</a>
</td></tr>
</table>

<p style="margin:0 0 14px 0;font-size:15px;line-height:22px;font-weight:700;color:${BRAND.ink};">What happens next</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px 0;">
${step(1, `Select <strong>Accept invite</strong> and sign in as <strong>${email}</strong>.`)}
${step(2, 'If asked, verify your email address. Your access activates once it is verified.')}
${step(3, `<strong>${workspace}</strong> opens in your Aegora console.`)}
</table>

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td style="border-top:1px solid ${BRAND.rim};padding-top:20px;font-family:${FONT_STACK};">
<p style="margin:0 0 4px 0;font-size:13px;line-height:20px;color:${BRAND.muted};">Button not working? Paste this link into your browser:</p>
<p style="margin:0;font-size:13px;line-height:20px;word-break:break-all;"><a href="${href}" target="_blank" rel="noopener" style="color:${BRAND.indigo};text-decoration:underline;">${href}</a></p>
</td></tr>
</table>

</td></tr>
</table>
</td></tr>

<tr><td align="center" style="padding:24px 24px 0 24px;font-family:${FONT_STACK};font-size:12px;line-height:18px;color:${BRAND.muted};">
This invitation was sent to ${email} because a workspace owner invited this address on Aegora. If you weren't expecting it, you can safely ignore this email. No account is created until you sign in.<br><br>
<span style="color:${BRAND.indigo};font-weight:600;">Aegora</span> &middot; Autonomy, without losing control
</td></tr>

</table>
</td></tr>
</table>
</body>
</html>`;
}
