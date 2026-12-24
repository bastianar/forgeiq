import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: {
    // Read directly so that commands which need no database also run without .env.
    url: process.env.DATABASE_URL ?? '',
  },
});
