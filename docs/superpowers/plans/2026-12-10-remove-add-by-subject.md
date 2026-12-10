# Remove Add-Member-by-IdP-Subject Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make "invite by email" the only way to add a workspace member by removing the unverified free-text `userSubject` from `POST /v1/workspaces/:workspaceId/members`.

**Architecture:** The DTO drops `userSubject` and requires `email`. `MembershipsService.addMember` always stores `pending:email:<normalized>`, and the existing `bindPendingByEmail` sets the real subject on first login. The global `ValidationPipe` (`forbidNonWhitelisted: true`) turns any old client that still sends `userSubject` into a 400.

**Tech Stack:** NestJS, class-validator, Prisma, Jest (`npm test`, `npm run test:e2e`), oxlint, Prettier.

**Spec:** `docs/superpowers/specs/2026-12-10-remove-add-by-subject-design.md`

## Global Constraints

- No Prisma schema change and no migration. Existing subject-bound rows stay valid.
- `MembershipResponseDto.userSubject` stays unchanged (null while pending).
- This is a breaking change to the request contract. `openapi/openapi.json` must be regenerated in the same PR.
- Do not weaken or delete existing tests. Do not push or merge without explicit user instruction.
- Commits end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## File Map

| File | Change |
|---|---|
| `src/modules/memberships/dto/add-member.dto.ts` | Remove `userSubject`, make `email` required, add `@IsEmail()` |
| `src/modules/memberships/dto/add-member.dto.spec.ts` | **New**: validation tests through the real `ValidationPipe` options |
| `src/modules/memberships/memberships.service.ts` | Simplify `addMember` to email-only |
| `src/modules/memberships/memberships.service.spec.ts` | Add conflict tests |
| `src/modules/memberships/memberships.controller.ts` | Stop forwarding `userSubject` and update the summary |
| `openapi/openapi.json` | Regenerate |

---

### Task 1: Email-only add-member contract (DTO, service, controller)

**Files:**
- Modify: `src/modules/memberships/dto/add-member.dto.ts`
- Create: `src/modules/memberships/dto/add-member.dto.spec.ts`
- Modify: `src/modules/memberships/memberships.service.ts` (`addMember`, about lines 128-204)
- Modify: `src/modules/memberships/memberships.service.spec.ts` (append to `describe('MembershipsService')`)
- Modify: `src/modules/memberships/memberships.controller.ts` (`addMember`, about lines 88-106)

**Interfaces:**
- Produces: `AddMemberDto { email: string; role: WorkspaceRoleName }`
- Produces: `MembershipsService.addMember(input: { workspaceId: string; actorSubject: string; email: string; role: WorkspaceRoleName }): Promise<MembershipView>`

- [ ] **Step 1: Write the failing DTO validation test**

Create `src/modules/memberships/dto/add-member.dto.spec.ts`:

```ts
import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { WorkspaceRoles } from '../../identity/workspace-permissions';
import { AddMemberDto } from './add-member.dto';

// Same options as configureApp() in src/app/http/configure-app.ts.
const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

const validate = (body: unknown) =>
  pipe.transform(body, { type: 'body', metatype: AddMemberDto, data: '' });

describe('AddMemberDto', () => {
  it('accepts email + role', async () => {
    await expect(
      validate({ email: 'ada@example.com', role: WorkspaceRoles.DEVELOPER }),
    ).resolves.toMatchObject({ email: 'ada@example.com' });
  });

  it('rejects userSubject (add-by-subject removed)', async () => {
    await expect(
      validate({
        email: 'ada@example.com',
        userSubject: 'auth0|abc123',
        role: WorkspaceRoles.DEVELOPER,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a subject-only body', async () => {
    await expect(
      validate({ userSubject: 'auth0|abc123', role: WorkspaceRoles.DEVELOPER }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a missing email', async () => {
    await expect(
      validate({ role: WorkspaceRoles.DEVELOPER }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a malformed email', async () => {
    await expect(
      validate({ email: 'not-an-email', role: WorkspaceRoles.DEVELOPER }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
```

- [ ] **Step 2: Run it and confirm the expected failures**

Run: `npm test -- src/modules/memberships/dto/add-member.dto.spec.ts`
Expected: "rejects userSubject", "rejects a missing email" and "rejects a malformed email" FAIL, because the current DTO allows these bodies. "rejects a subject-only body" may already fail for the same reason. "accepts email + role" PASSES.

- [ ] **Step 3: Update the DTO**

Replace the body of `src/modules/memberships/dto/add-member.dto.ts` with:

```ts
import { ApiProperty } from '@nestjs/swagger';
import {
  IsEmail,
  IsEnum,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  WorkspaceRoles,
  type WorkspaceRoleName,
} from '../../identity/workspace-permissions';

/**
 * Invite a member by email. The membership stays pending until the invitee
 * logs in and the IdP-verified subject is bound to it. There is deliberately
 * no free-text subject field: an unverified subject would grant access
 * immediately to whoever owns it.
 */
export class AddMemberDto {
  @ApiProperty({ example: 'ada@example.com' })
  @IsString()
  @IsEmail()
  @MinLength(3)
  @MaxLength(320)
  email!: string;

  @ApiProperty({ enum: Object.values(WorkspaceRoles), example: 'DEVELOPER' })
  @IsEnum(WorkspaceRoles)
  role!: WorkspaceRoleName;
}
```

- [ ] **Step 4: Run the DTO tests**

Run: `npm test -- src/modules/memberships/dto/add-member.dto.spec.ts`
Expected: all 5 PASS. `npm run typecheck` now fails in the controller (`body.userSubject` no longer exists). Steps 7-8 fix that.

- [ ] **Step 5: Write the failing service conflict tests**

Append inside `describe('MembershipsService', ...)` in `src/modules/memberships/memberships.service.spec.ts`:

```ts
  async function ownedWorkspace() {
    const harness = createHarness();
    const workspace = await harness.service.createWorkspace({
      userSubject: 'auth0|owner',
      name: 'Ops',
    });
    harness.access.seed({
      workspaceId: workspace.id,
      userSubject: 'auth0|owner',
      role: WorkspaceRoles.OWNER,
    });
    return { ...harness, workspace };
  }

  it('rejects inviting the same email twice (case-insensitive)', async () => {
    const { service, workspace } = await ownedWorkspace();
    await service.addMember({
      workspaceId: workspace.id,
      actorSubject: 'auth0|owner',
      email: 'ada@example.com',
      role: WorkspaceRoles.DEVELOPER,
    });
    await expect(
      service.addMember({
        workspaceId: workspace.id,
        actorSubject: 'auth0|owner',
        email: ' ADA@example.com ',
        role: WorkspaceRoles.REVIEWER,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.MEMBERSHIP_CONFLICT,
    } satisfies Partial<AppError>);
  });

  it('rejects inviting an email whose membership is already bound', async () => {
    const { service, workspace } = await ownedWorkspace();
    await service.addMember({
      workspaceId: workspace.id,
      actorSubject: 'auth0|owner',
      email: 'ada@example.com',
      role: WorkspaceRoles.DEVELOPER,
    });
    // First login binds auth0|ada to the pending row.
    await service.listMyWorkspaces({
      userSubject: 'auth0|ada',
      email: 'ada@example.com',
    });
    await expect(
      service.addMember({
        workspaceId: workspace.id,
        actorSubject: 'auth0|owner',
        email: 'ada@example.com',
        role: WorkspaceRoles.REVIEWER,
      }),
    ).rejects.toMatchObject({
      code: ErrorCodes.MEMBERSHIP_CONFLICT,
    } satisfies Partial<AppError>);
  });

  it('always stores a pending subject derived from the email', async () => {
    const { service, workspace, memberships } = await ownedWorkspace();
    const view = await service.addMember({
      workspaceId: workspace.id,
      actorSubject: 'auth0|owner',
      email: 'Grace@Example.com',
      role: WorkspaceRoles.DEVELOPER,
    });
    expect(view.status).toBe('pending');
    const row = [...memberships.values()].find((r) => r.id === view.id)!;
    expect(row.userSubject).toBe(pendingSubjectForEmail('grace@example.com'));
  });
```


- [ ] **Step 6: Run the service tests**

Run: `npm test -- src/modules/memberships/memberships.service.spec.ts`
Expected: the new tests PASS against the current behavior. They pin behavior that must survive the refactor. If one FAILS, stop and investigate before you continue, because it means the current conflict handling differs from the spec.

- [ ] **Step 7: Simplify `addMember` in the service**

In `src/modules/memberships/memberships.service.ts`, replace the whole `addMember` method with:

```ts
  async addMember(input: {
    workspaceId: string;
    actorSubject: string;
    email: string;
    role: WorkspaceRoleName;
  }): Promise<MembershipView> {
    await this.workspaceAccess.assertCan(
      input.actorSubject,
      input.workspaceId,
      WorkspacePermissions.MEMBERS_WRITE,
    );

    if (!Object.values(WorkspaceRoles).includes(input.role)) {
      throw new AppError(
        ErrorCodes.MEMBERSHIP_INVALID,
        'Unknown workspace role',
        400,
      );
    }

    const emailRaw = input.email?.trim();
    if (!emailRaw) {
      throw new AppError(ErrorCodes.MEMBERSHIP_INVALID, 'Email is required', 400);
    }
    const email = normalizeEmail(emailRaw);
    // Never accept a caller-supplied subject: the real IdP subject is bound
    // on first login by bindPendingByEmail.
    const userSubject = pendingSubjectForEmail(email);

    const conflict = await this.prisma.workspaceMembership.findFirst({
      where: {
        workspaceId: input.workspaceId,
        OR: [{ userSubject }, { email }],
      },
    });
    if (conflict) {
      throw new AppError(
        ErrorCodes.MEMBERSHIP_CONFLICT,
        'Member already exists in this workspace',
        409,
      );
    }

    try {
      const row = await this.prisma.workspaceMembership.create({
        data: {
          workspaceId: input.workspaceId,
          userSubject,
          email,
          role: input.role,
        },
      });
      return toView(row);
    } catch {
      throw new AppError(
        ErrorCodes.MEMBERSHIP_CONFLICT,
        'Member already exists in this workspace',
        409,
      );
    }
  }
```

Keep the `isPendingSubject` import: other methods in the file (listing, owner checks, `toView`) still use it.

- [ ] **Step 8: Update the controller**

In `src/modules/memberships/memberships.controller.ts`, in `addMember`:

```ts
  @ApiOperation({ summary: 'Invite a member by email' })
```

and in the call:

```ts
    const row = await this.memberships.addMember({
      workspaceId: workspace.workspaceId,
      actorSubject: workspace.userSubject,
      email: body.email,
      role: body.role,
    });
```

- [ ] **Step 9: Run the module tests, typecheck and lint**

Run:
```bash
npm test -- src/modules/memberships
npm run typecheck
npm run lint
npm run format:check
```
Expected: all memberships specs PASS (including the existing "adds a pending email member and binds on list"). Typecheck, lint and format report no errors. If formatting fails, run `npm run format` and re-check.

- [ ] **Step 10: Commit**

```bash
git add src/modules/memberships
git commit -F - <<'EOF'
feat(memberships)!: invite members by email only

Remove free-text userSubject from POST /workspaces/:id/members. A
caller-supplied subject created an immediately active membership with
no IdP verification. Memberships are now always pending until the
invitee's verified subject is bound on first login.

BREAKING CHANGE: AddMember request requires email; userSubject is
rejected with 400.

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 2: Regenerate the OpenAPI contract and run full verification

**Files:**
- Modify: `openapi/openapi.json` (generated, never hand-edited)

**Interfaces:**
- Consumes: `AddMemberDto { email: string; role }` from Task 1.
- Produces: an OpenAPI `AddMemberDto` schema with `required: ["email", "role"]` and no `userSubject` property.

- [ ] **Step 1: Regenerate**

Run: `npm run openapi:export`
Expected: the build succeeds and `openapi/openapi.json` is rewritten.

- [ ] **Step 2: Inspect the diff**

Run: `git diff openapi/openapi.json`
Expected, and nothing else unrelated:
- the `AddMemberDto` schema loses `userSubject` and its `required` gains `email`;
- the add-member operation summary becomes "Invite a member by email".
`MembershipResponseDto.userSubject` must still be present. If unrelated schemas changed, stop and find out why (for example, the generator ran against uncommitted changes from another branch).

- [ ] **Step 3: Full verification**

Run:
```bash
npm run verify
git diff --check
```
Expected: format, lint, typecheck, unit tests, e2e tests and build all pass, and `git diff --check` prints nothing. Record the actual output. Do not claim a pass you did not see.

- [ ] **Step 4: Commit**

```bash
git add openapi/openapi.json
git commit -F - <<'EOF'
chore(openapi): regenerate for email-only member invites

Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>
EOF
```

---

### Handoff (outside this repo): frontend

Not executed in this plan. Write it in the PR description so it ships together:

1. Remove the "Advanced: add by IdP subject" disclosure and its input from the members screen.
2. Regenerate the API client from the new `openapi/openapi.json`. The invite call sends only `{ email, role }`.
3. Deploy the frontend no later than the backend. An old frontend that sends `userSubject` now gets a 400.
