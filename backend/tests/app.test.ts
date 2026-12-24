import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';

describe('application smoke test', () => {
  it('responds 404 for unknown routes without exposing the framework', async () => {
    const response = await request(createApp()).get('/does-not-exist');

    expect(response.status).toBe(404);
    expect(response.headers['x-powered-by']).toBeUndefined();
  });
});
