import { ConsoleLogger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { configureApp } from './app/http/configure-app';
import { startTelemetry } from './app/observability/tracing';
import { AppModule } from './app.module';

async function bootstrap() {
  await startTelemetry();

  const app = await NestFactory.create(AppModule, {
    logger: new ConsoleLogger({ json: true }),
  });
  configureApp(app);

  const configService = app.get(ConfigService);
  const port = parsePort(configService.get<string>('PORT'));
  await app.listen(port);
}

function parsePort(value: string | undefined): number {
  if (value === undefined || value === '') {
    return 4000;
  }

  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer from 1 to 65535');
  }

  return port;
}

void bootstrap();
