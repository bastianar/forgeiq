import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';
import { testDatabaseUrl } from './database-url.js';

/** Rebuilds the test database from the committed migrations. */
export default async function setup() {
  const client = new pg.Client({ connectionString: testDatabaseUrl() });
  await client.connect();
  try {
    await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
    const root = new URL('../../prisma/migrations/', import.meta.url);
    const entries = await readdir(root, { withFileTypes: true });
    for (const entry of entries
      .filter((e) => e.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name))) {
      await client.query(await readFile(new URL(`${entry.name}/migration.sql`, root), 'utf8'));
    }
  } finally {
    await client.end();
  }
}
