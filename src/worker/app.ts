import type { SessionAnswer } from '@shared/auth';
import type { HealthStatus } from '@shared/health';
import { Hono } from 'hono';
import { sessionEnded } from './access';
import { auditLog } from './auditLog';
import { backupStatus } from './backupStatus';
import { coverageGoals } from './coverageGoals';
import { dashboardSummaries } from './dashboardSummaries';
import type { AppEnv } from './env';
import { epiRecords } from './epiRecords';
import { facilities } from './facilities';
import { fiscalYears } from './fiscalYears';
import { googleSignIn } from './googleSignIn';
import { imports } from './imports';
import { openData } from './openData';
import { apiHeaders, requireOwnOrigin } from './protections';
import { registration } from './registration';
import { endSession, readSession } from './session';
import { users } from './users';
import { vaccineRules } from './vaccineRules';

export const app = new Hono<AppEnv>();

app.use(apiHeaders);
app.use(requireOwnOrigin);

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

app.route('/api/auth/google', googleSignIn);
app.route('/api/registration', registration);
app.route('/api/users', users);
app.route('/api/facilities', facilities);
app.route('/api/coverage-goals', coverageGoals);
app.route('/api/dashboard-summaries', dashboardSummaries);
app.route('/api/vaccine-rules', vaccineRules);
app.route('/api/fiscal-years', fiscalYears);
app.route('/api/epi-records', epiRecords);
app.route('/api/imports', imports);
app.route('/api/opendata', openData);
app.route('/api/audit-log', auditLog);
app.route('/api/backup-status', backupStatus);

app.get('/api/session', async (c) => {
  const user = await readSession(c);
  if (user === 'ended') return sessionEnded(c);
  return c.json<SessionAnswer>({ user });
});

app.delete('/api/session', async (c) => {
  await endSession(c);
  return c.body(null, 204);
});

// Only /api/* reaches the Worker; static assets answer every other path (cloudflare.config.ts).
app.notFound((c) => c.json({ error: { code: 'NOT_FOUND', message: 'No such API route' } }, 404));

app.onError((error, c) => {
  console.error('Unhandled error', error);
  return c.json({ error: { code: 'INTERNAL', message: 'Unexpected server error' } }, 500);
});
