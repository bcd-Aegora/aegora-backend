const DEFAULT_TEST_DATABASE_URL =
  'postgresql://aegora:aegora@127.0.0.1:5434/aegora_test';

/**
 * Database tests write and delete rows, so they never read DATABASE_URL and
 * refuse any database whose name does not end in `_test`.
 */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL ?? DEFAULT_TEST_DATABASE_URL;
  const database = new URL(url).pathname.slice(1);
  if (!database.endsWith('_test')) {
    throw new Error(
      `Refusing to run database tests against "${database}": the database name must end in _test`,
    );
  }
  return url;
}
