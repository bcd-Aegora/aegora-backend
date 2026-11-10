import {
  INestApplication,
  RequestMethod,
  ValidationPipe,
} from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ApiExceptionFilter } from './api-exception.filter';
import { requestIdMiddleware } from './request-id.middleware';

export function configureApp(app: INestApplication): void {
  // Middleware runs before guards, so auth failures still get a correlation id.
  app.use(requestIdMiddleware);
  app.setGlobalPrefix('v1', {
    exclude: [{ path: 'health/(.*)', method: RequestMethod.ALL }],
  });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new ApiExceptionFilter());
  app.enableShutdownHooks();

  const openApiConfig = new DocumentBuilder()
    .setTitle('Aegora API')
    .setDescription(
      'Financial governance control plane. Policy decisions are deterministic and are not taken from model output. Decision vocabulary is ALLOW | REVIEW | BLOCK (ADR-0009).',
    )
    .setVersion('0.0.1')
    .addBearerAuth()
    .addApiKey(
      {
        type: 'apiKey',
        in: 'header',
        name: 'X-Workspace-Id',
        description: 'Workspace scope for authorized governance operations',
      },
      'workspace-id',
    )
    .build();

  SwaggerModule.setup('docs', app, () =>
    SwaggerModule.createDocument(app, openApiConfig),
  );
}
