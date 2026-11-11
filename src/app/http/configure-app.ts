import {
  INestApplication,
  RequestMethod,
  ValidationPipe,
} from '@nestjs/common';
import { SwaggerModule } from '@nestjs/swagger';
import { ApiExceptionFilter } from './api-exception.filter';
import { createOpenApiDocument } from './openapi-document';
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

  SwaggerModule.setup('docs', app, () => createOpenApiDocument(app));
}
