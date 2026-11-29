import { type INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from '@nestjs/swagger';
import {
  ApiErrorDetailDto,
  ApiErrorResponseDto,
} from '../errors/api-error-response.dto';

/** Shared OpenAPI document used by `/docs` and `npm run openapi:export`. */
export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  const openApiConfig = new DocumentBuilder()
    .setTitle('Aegora API')
    .setDescription(
      'Financial governance control plane. Policy decisions are deterministic and are not taken from model output. Decision vocabulary is ALLOW | REVIEW | BLOCK.',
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

  return SwaggerModule.createDocument(app, openApiConfig, {
    extraModels: [ApiErrorResponseDto, ApiErrorDetailDto],
  });
}
