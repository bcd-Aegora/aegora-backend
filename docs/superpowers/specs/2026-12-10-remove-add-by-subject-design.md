# Remove "add member by IdP subject"

Date: 2026-12-10
Status: Approved design, not yet implemented

## Problem

`POST /workspaces/:workspaceId/members` accepts an optional free-text `userSubject`
(for example `auth0|abc123`). When it is supplied, the membership is created **active
immediately**. Nothing checks that the subject exists in the IdP or that it belongs to
the person the admin meant to add.

Risks:

- A typo creates a membership that nobody can use, and nothing reports it.
- A wrong subject that belongs to a real user gives that user workspace access at once,
  including roles that can authorize payments. Nobody is invited and no email confirms it.
  This conflicts with AGENTS.md invariant 8, which keeps RBAC strict on the server.
- A client can send a `userSubject` that starts with the internal `pending:email:` prefix.
  No exploit is known today, but an internal format should not be accepted as input.

The frontend shows this as "Advanced: add by IdP subject". Admins seldom know a user's subject.

## Evidence that nothing depends on it

- No unit, e2e or db test calls `addMember` with `userSubject`. Tests give users access
  through `InMemoryWorkspaceAccess.seed()`.
- `scripts/demo-smoke*.mjs` and `scripts/local-up.ps1` do not call `/members`.
  There is no Prisma seed file.
- The only places it appears are `AddMemberDto.userSubject`, the subject branch in
  `MembershipsService.addMember`, and `openapi/openapi.json`. The frontend form is the
  only client.

## Decision

Remove adding members by subject from both the UI and the API. Adding by email, which
binds the real subject on first login, becomes the only way to add a member.

## Changes

### Backend (`src/modules/memberships`)

1. `dto/add-member.dto.ts`: delete `userSubject` and make `email` required
   (keep `@IsString`, `@MinLength(3)`, `@MaxLength(320)`, and add `@IsEmail()`).
2. `memberships.service.ts` `addMember`:
   - input becomes `{ workspaceId, actorSubject, email, role }`;
   - always store `userSubject = pendingSubjectForEmail(email)`;
   - remove the "Provide email and/or userSubject" and "Pending subjects require an email"
     branches;
   - the conflict check matches on `email` OR the pending subject for that email.
3. `memberships.controller.ts`: stop passing `body.userSubject`, and change the
   `@ApiOperation` summary to "Invite a member by email".
4. Leave `MembershipResponseDto.userSubject` as it is. Responses still return the bound
   subject, or null while the membership is pending.

The global `ValidationPipe` uses `whitelist: true, forbidNonWhitelisted: true`
(`src/app/http/configure-app.ts`). Old clients that still send `userSubject` therefore get
a **400** rather than having the field silently ignored, so the break is easy to see.

### API contract

- Regenerate `openapi/openapi.json` with `npm run openapi:export`. In the AddMember
  request schema, `email` becomes required and `userSubject` is removed.
- This is a **breaking change to the request**. The frontend change and the regenerated
  client must ship together with it.

### Frontend (separate repo)

- Remove the "Advanced: add by IdP subject" disclosure and its input.
- Regenerate the API client. The invite form sends only `{ email, role }`.

### Data

- No migration. Existing memberships that were added by subject stay valid, and their
  `userSubject` values are untouched.

## Tests

Add to `memberships.service.spec.ts` and/or an e2e spec:

- Adding a member by email creates a pending membership. This test already exists; keep it.
- Inviting the same email twice gives `MEMBERSHIP_CONFLICT`, and so does inviting an email
  whose membership is already bound.
- HTTP: a request body containing `userSubject` gives 400.
- HTTP: a request body without `email` gives 400.

Verification: `scripts/verify.sh` (tests, typecheck, lint, build) and `git diff --check`.

## Out of scope

- Machine or service-account members that have no email. If they are needed, design a
  verified flow separately, for example an Auth0 Management API lookup or a dedicated
  service-principal model. Do not bring back a free-text subject field.
