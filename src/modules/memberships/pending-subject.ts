/** Prefix for email-only memberships until an IdP subject is bound. */
export const PENDING_EMAIL_PREFIX = 'pending:email:';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function pendingSubjectForEmail(email: string): string {
  return `${PENDING_EMAIL_PREFIX}${normalizeEmail(email)}`;
}

export function isPendingSubject(userSubject: string): boolean {
  return userSubject.startsWith(PENDING_EMAIL_PREFIX);
}
