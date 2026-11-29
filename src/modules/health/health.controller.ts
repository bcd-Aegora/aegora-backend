import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../identity/public.decorator';
import { ReadinessService } from './readiness.service';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly readiness: ReadinessService) {}

  @Public()
  @Get('live')
  @ApiOperation({ summary: 'Process is running' })
  @ApiOkResponse({
    schema: {
      example: { status: 'ok' },
    },
  })
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Public()
  @Get('ready')
  @ApiOperation({
    summary:
      'Postgres + Redis required; blockchain_rpc is informational (skipped when unset)',
  })
  @ApiOkResponse({
    schema: {
      example: {
        status: 'ok',
        checks: [
          { name: 'postgres', kind: 'required', status: 'ok' },
          { name: 'redis', kind: 'required', status: 'ok' },
          {
            name: 'blockchain_rpc',
            kind: 'info',
            status: 'skipped',
            detail: 'BLOCKCHAIN_RPC_URL not set',
          },
        ],
      },
    },
  })
  ready() {
    return this.readiness.check();
  }
}
