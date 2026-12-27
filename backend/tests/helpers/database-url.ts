import 'dotenv/config';

/** Tests wipe this database, so its name must make that intent obvious. */
export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('Set TEST_DATABASE_URL to run the backend tests');
  if (!new URL(url).pathname.slice(1).includes('test')) {
    throw new Error('TEST_DATABASE_URL must point to a database whose name contains "test"');
  }
  return url;
}
