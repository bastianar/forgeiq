import { Writable } from 'node:stream';
import express, { type Express, type RequestHandler } from 'express';
import { pino } from 'pino';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { errorHandler } from '../src/middleware/error-handler.js';
import { requestLogger } from '../src/middleware/request-logger.js';
import { validate, validatedInput } from '../src/middleware/validate.js';
import { createLogger } from '../src/shared/utils/logger.js';
import { createApp } from '../src/app.js';
import { createDatabase } from '../src/shared/db/prisma.js';
import { db, env, newApp } from './helpers/app.js';

function appWith(...handlers: RequestHandler[]): Express {
  const app = express();
  app.use(requestLogger(createLogger('test')), express.json());
  app.post('/t', ...handlers);
  app.use(errorHandler);
  return app;
}

describe('GET /api/v1/health', () => {
  it('returns the success envelope with safe status only', async () => {
    const response = await request(newApp()).get('/api/v1/health');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      success: true,
      message: 'Service is healthy',
      data: { status: 'ok', dependencies: { database: 'up' } },
    });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-request-id']).toBeDefined();
  });
});

describe('health with an unreachable database', () => {
  it('returns 503 without connection details', async () => {
    const broken = createDatabase('postgresql://nobody:hunter2@127.0.0.1:1/forgeiq_test');
    const response = await request(createApp({ env, db: broken })).get('/api/v1/health');

    expect(response.status).toBe(503);
    expect(response.body.data).toEqual({ status: 'degraded', dependencies: { database: 'down' } });
    expect(JSON.stringify(response.body)).not.toContain('hunter2');
    await broken.$disconnect();
  });
});

describe('errors', () => {
  it('returns the error envelope for unknown routes', async () => {
    const response = await request(newApp()).get('/does-not-exist');

    expect(response.status).toBe(404);
    expect(response.body).toEqual({
      success: false,
      message: 'Resource not found',
      error: { code: 'RESOURCE_NOT_FOUND', details: null },
    });
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('rejects malformed JSON with 400', async () => {
    const response = await request(newApp())
      .post('/api/v1/health')
      .set('Content-Type', 'application/json')
      .send('{"broken":');

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('hides internal error details', async () => {
    const response = await request(
      appWith(() => {
        throw new Error('database password is hunter2');
      }),
    ).post('/t');

    expect(response.status).toBe(500);
    expect(response.body.error.code).toBe('INTERNAL_SERVER_ERROR');
    expect(JSON.stringify(response.body)).not.toContain('hunter2');
  });
});

describe('validate', () => {
  const app = appWith(
    validate({
      query: z.object({ page: z.coerce.number().int().min(1).default(1) }),
      body: z.object({ name: z.string().min(1) }),
    }),
    (_req, res) => {
      res.json(validatedInput(res));
    },
  );

  it('passes parsed values to the handler', async () => {
    const response = await request(app).post('/t?page=2').send({ name: 'a', extra: true });

    expect(response.body).toEqual({ query: { page: 2 }, body: { name: 'a' } });
  });

  it('lists the invalid fields', async () => {
    const response = await request(app).post('/t?page=0').send({});

    expect(response.status).toBe(400);
    expect(response.body.error.details.map((d: { field: string }) => d.field)).toEqual([
      'query.page',
      'body.name',
    ]);
  });
});

describe('request logging', () => {
  it('omits headers and query strings', async () => {
    let output = '';
    const sink = new Writable({
      write(chunk: Buffer, _encoding, done) {
        output += chunk.toString();
        done();
      },
    });

    await request(createApp({ env, db, logger: pino(sink) }))
      .get('/api/v1/health?token=secret-query')
      .set('Authorization', 'Bearer secret-header');

    expect(output).toContain('/api/v1/health');
    expect(output).not.toContain('secret-query');
    expect(output).not.toContain('secret-header');
  });
});
