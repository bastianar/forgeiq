import 'dotenv/config';
import { z } from 'zod';
import { seedDemo } from '../src/modules/master-data/demo.seed.js';
import { createDatabase } from '../src/shared/db/prisma.js';
import { newPasswordSchema } from '../src/shared/utils/password.js';

const seedEnv = z.object({
  NODE_ENV: z.string().optional(),
  DATABASE_URL: z.url(),
  SEED_DEMO_PASSWORD: newPasswordSchema,
});

const parsed = seedEnv.safeParse(process.env);
if (!parsed.success) {
  const names = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
  throw new Error(`Invalid environment variables for seeding: ${names}`);
}
// Demo accounts share one password, so they never belong in a production database.
if (parsed.data.NODE_ENV === 'production') {
  throw new Error('Demo data cannot be seeded when NODE_ENV is production');
}

const db = createDatabase(parsed.data.DATABASE_URL);
try {
  await seedDemo(db, parsed.data.SEED_DEMO_PASSWORD);
  process.stdout.write('Demo seed completed\n');
} finally {
  await db.$disconnect();
}
