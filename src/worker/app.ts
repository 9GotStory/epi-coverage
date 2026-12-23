import type { HealthStatus } from '@shared/health';
import { Hono } from 'hono';

export const app = new Hono<{ Bindings: Cloudflare.Env }>();

app.get('/api/health', async (c) => {
  try {
    await c.env.DB.prepare('SELECT 1').first();
  } catch (error) {
    console.error('Health check: D1 did not answer', error);
    return c.json(
      { error: { code: 'DATABASE_UNAVAILABLE', message: 'Database health check failed' } },
      503,
    );
  }

  return c.json<HealthStatus>({
    status: 'ok',
    environment: c.env.APP_ENV,
    commit: c.env.COMMIT,
    database: 'connected',
  });
});

// Only /api/* reaches the Worker; static assets answer every other path (cloudflare.config.ts).
app.notFound((c) => c.json({ error: { code: 'NOT_FOUND', message: 'No such API route' } }, 404));
