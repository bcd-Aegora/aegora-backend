import {
  isPendingSubject,
  normalizeEmail,
  pendingSubjectForEmail,
} from './pending-subject';

describe('pending-subject', () => {
  it('normalizes email', () => {
    expect(normalizeEmail('  Ada@Example.COM ')).toBe('ada@example.com');
  });

  it('builds and detects pending subjects', () => {
    const subject = pendingSubjectForEmail('Ada@Example.COM');
    expect(subject).toBe('pending:email:ada@example.com');
    expect(isPendingSubject(subject)).toBe(true);
    expect(isPendingSubject('auth0|abc')).toBe(false);
  });
});
