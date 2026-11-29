import { execSync } from 'node:child_process';
import { testDatabaseUrl } from './test-database';

/** Creates the test database if needed and applies every migration to it. */
export default function globalSetup(): void {
  execSync('npx prisma migrate deploy', {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: testDatabaseUrl() },
  });
}
