import { Controller, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../identity/public.decorator';
import { assertBootstrapAllowed } from './assert-bootstrap-allowed';
import { DevBootstrapService } from './dev-bootstrap.service';

@ApiTags('dev')
@Controller('dev')
export class DevBootstrapController {
  constructor(
    private readonly bootstrap: DevBootstrapService,
    private readonly config: ConfigService,
  ) {}

  @Public()
  @Post('bootstrap')
  @ApiOperation({
    summary: 'Ensure local demo workspace + membership (non-production only)',
  })
  @ApiOkResponse({
    schema: {
      type: 'object',
      properties: {
        workspaceId: { type: 'string' },
        userSubject: { type: 'string' },
        memberships: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              userSubject: { type: 'string' },
              role: { type: 'string' },
            },
          },
        },
      },
    },
  })
  async bootstrapDemo(): Promise<{
    workspaceId: string;
    userSubject: string;
    memberships: ReadonlyArray<{ userSubject: string; role: string }>;
  }> {
    assertBootstrapAllowed(this.config.get<string>('NODE_ENV'));
    return this.bootstrap.ensureDemoWorkspace();
  }
}
