import 'dotenv/config';
import { z } from 'zod';
import { createDatabase } from '../src/shared/db/prisma.js';
import { seedIdentity } from '../src/modules/users/identity.seed.js';
import { newPasswordSchema } from '../src/shared/utils/password.js';

const seedEnv = z.object({
  DATABASE_URL: z.url(),
  SEED_ADMIN_EMAIL: z.string().trim().toLowerCase().pipe(z.email()),
  SEED_ADMIN_PASSWORD: newPasswordSchema,
});

const parsed = seedEnv.safeParse(process.env);
if (!parsed.success) {
  const names = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
  throw new Error(`Invalid environment variables for seeding: ${names}`);
}

const db = createDatabase(parsed.data.DATABASE_URL);
try {
  await seedIdentity(db, {
    email: parsed.data.SEED_ADMIN_EMAIL,
    password: parsed.data.SEED_ADMIN_PASSWORD,
  });
  process.stdout.write('Seed completed\n');
} finally {
  await db.$disconnect();
}
