import { z } from 'zod';

const optionalText = z
  .string()
  .optional()
  .transform((value) => value?.trim() || undefined);

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(5000),
    /** Comma-separated list of origins allowed to call the API. */
    FRONTEND_URL: z
      .string()
      .default('http://localhost:5173')
      .transform((value) => value.split(',').map((origin) => origin.trim()))
      .pipe(z.array(z.url()).min(1))
      .transform((urls) => urls.map((url) => new URL(url).origin)),
    APP_TIMEZONE: z.string().min(1).default('Asia/Jakarta'),
    APP_CURRENCY: z.string().length(3).default('IDR'),
    DATABASE_URL: z.url(),
    JWT_ACCESS_SECRET: z.string().min(32),
    JWT_REFRESH_SECRET: z.string().min(32),
    ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),
    COOKIE_SAMESITE: z.enum(['lax', 'none']).default('lax'),
    /** Number of reverse proxies in front of the app, for client IP detection. */
    TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
    /** Without a key and a model the assistant answers AI_SERVICE_UNAVAILABLE. */
    OPENAI_API_KEY: optionalText,
    OPENAI_MODEL: optionalText,
    AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(100).max(16000).default(4000),
    /** Questions one user may ask per 15 minutes. */
    AI_RATE_LIMIT: z.coerce.number().int().min(1).max(1000).default(30),
  })
  .refine((env) => env.JWT_ACCESS_SECRET !== env.JWT_REFRESH_SECRET, {
    path: ['JWT_REFRESH_SECRET'],
    message: 'must differ from JWT_ACCESS_SECRET',
  });

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    // Report variable names only, never their values.
    const names = result.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new Error(`Invalid environment variables: ${names}`);
  }
  return result.data;
}
