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
