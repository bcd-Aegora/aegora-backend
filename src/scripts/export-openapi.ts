import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { configureApp } from '../app/http/configure-app';
import { createOpenApiDocument } from '../app/http/openapi-document';

/**
 * Boots the Nest app (no listen), writes the OpenAPI document for FE codegen.
 * Requires the same env as local API (DATABASE_URL, REDIS_URL).
 * Run from the repo root via `npm run openapi:export`.
 */
async function main(): Promise<void> {
  const app = await NestFactory.create(AppModule, { logger: false });
  configureApp(app);
  const document = createOpenApiDocument(app);

  const outDir = path.resolve(process.cwd(), 'openapi');
  await mkdir(outDir, { recursive: true });
  const outFile = path.join(outDir, 'openapi.json');
  await writeFile(outFile, `${JSON.stringify(document, null, 2)}\n`, 'utf8');

  await app.close();
  process.stdout.write(`Wrote ${outFile}\n`);
}

void main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exitCode = 1;
});
