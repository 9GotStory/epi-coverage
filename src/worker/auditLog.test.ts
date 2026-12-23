/** Issue #241 — who reads the Audit Log (CONTEXT.md §32) over HTTP, and what it says. All data is synthetic. */
import { auditLogAnswerSchema } from '@shared/auditLog';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { givenFacilities, givenUser, resetAccounts } from './test/accounts';
import { browser, signedInAs } from './test/signIn';

const givenEvent = (logId: string, timestamp: string) =>
  env.DB.prepare(
    `INSERT INTO audit_logs (log_id, user_id, email, action, details, timestamp)
     VALUES (?, 'SYSTEM', 'old@example.test', 'synthetic_action', 'Synthetic details', ?)`,
  )
    .bind(logId, timestamp)
    .run();

beforeEach(resetAccounts);

describe('GET /api/audit-log', () => {
  it.each(['admin', 'superadmin'])('is read by the Role %s, newest first', async (role) => {
    await givenEvent('second', '2026-02-01T00:00:00.000Z');
    await givenEvent('third', '2026-03-01T00:00:00.000Z');
    await givenEvent('first', '2026-01-01T00:00:00.000Z'); // written later about an earlier time
    const tab = await signedInAs({ role });

    const response = await tab.get('/api/audit-log');

    expect(response.status).toBe(200);
    const { events } = auditLogAnswerSchema.parse(await response.json());
    expect(events.map((event) => event.log_id)).toEqual(['third', 'second', 'first']);
    expect(events[2]).toEqual({
      log_id: 'first',
      email: 'old@example.test',
      action: 'synthetic_action',
      details: 'Synthetic details',
      timestamp: '2026-01-01T00:00:00.000Z',
    });
  });

  it('says what an administrator changed, and for whom', async () => {
    await givenUser({ id: 'U-2', google_id: 'synthetic-sub-2', email: 'target@example.test' });
    await givenFacilities();
    const tab = await signedInAs({ role: 'superadmin', email: 'superadmin@example.test' });

    await tab.patch('/api/users/U-2', { status: 'approved', role: 'admin', hoscode: '00588' });

    const { events } = auditLogAnswerSchema.parse(await (await tab.get('/api/audit-log')).json());
    expect(events.map(({ email, action, details }) => ({ email, action, details }))).toEqual(
      expect.arrayContaining([
        {
          email: 'superadmin@example.test',
          action: 'update_user_status',
          details: 'Updated target@example.test status to approved and role to admin',
        },
        {
          email: 'superadmin@example.test',
          action: 'update_user_facility',
          details: 'Updated target@example.test facility to 00588',
        },
      ]),
    );
    expect(events).toHaveLength(2);
  });

  it.each(['user', 'Superadmin', ''])('is refused to the Role %j', async (role) => {
    await givenEvent('first', '2026-01-01T00:00:00.000Z');
    const tab = await signedInAs({ role });

    const response = await tab.get('/api/audit-log');

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: { code: 'FORBIDDEN', message: expect.any(String) },
    });
  });

  it('answers 401 without a Session', async () => {
    expect((await browser().get('/api/audit-log')).status).toBe(401);
  });
});
