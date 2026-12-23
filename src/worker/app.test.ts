import { healthStatusSchema } from '@shared/health';
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from './app';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('GET /api/health', () => {
  it('reports the environment, the deployed commit and that D1 answers', async () => {
    const response = await app.request('/api/health', {}, env);

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      status: 'ok',
      environment: 'local',
      commit: 'local',
      database: 'connected',
    });
    expect(healthStatusSchema.safeParse(body).success).toBe(true);
  });

  it('answers 503 when D1 does not answer, and keeps the cause in the log only', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const cause = new Error('D1_ERROR: synthetic outage');
    const DB = {
      prepare: () => {
        throw cause;
      },
    } as unknown as D1Database;

    const response = await app.request('/api/health', {}, { ...env, DB });

    expect(response.status).toBe(503);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({
      error: { code: 'DATABASE_UNAVAILABLE', message: 'Database health check failed' },
    });
    expect(consoleError).toHaveBeenCalledWith(expect.any(String), cause);
  });
});

describe('unknown /api/* routes', () => {
  it('answers a JSON 404, never the single-page app', async () => {
    const response = await app.request('/api/does-not-exist', {}, env);

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: { code: 'NOT_FOUND', message: 'No such API route' },
    });
  });
});
