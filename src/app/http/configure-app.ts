import {
  INestApplication,
  RequestMethod,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SwaggerModule } from '@nestjs/swagger';
import { ApiExceptionFilter } from './api-exception.filter';
import { createOpenApiDocument } from './openapi-document';
import { requestIdMiddleware } from './request-id.middleware';
import { securityHeadersMiddleware } from './security-headers.middleware';

export function configureApp(app: INestApplication): void {
  // Middleware runs before guards, so auth failures still get a correlation id.
  app.use(requestIdMiddleware);
  app.use(securityHeadersMiddleware);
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

  const nodeEnv =
    app.get(ConfigService).get<string>('NODE_ENV') ?? 'development';
  // OpenAPI UI is a local/dev convenience — keep it off production surfaces.
  if (nodeEnv !== 'production') {
    SwaggerModule.setup('docs', app, () => createOpenApiDocument(app));
  }
}
