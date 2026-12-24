import type { AuditEvent, AuditLogAnswer } from '@shared/auditLog';
import { type Context, Hono } from 'hono';
import { requireAdmin, requireUser } from './access';
import type { AppEnv } from './env';

/** Longer than any real browser sends; a client chooses this text freely. */
const MAX_USER_AGENT = 512;

/** Something that must hold inside the transaction for a statement of it to write. */
export type Condition = { sql: string; params: string[] };

/**
 * The statement that writes one Audit Log event. The IP address and User-Agent are the ones the
 * server observed on this request; a client never supplies them as data.
 */
export function auditEvent(
  c: Context<AppEnv>,
  actor: { id: string; email: string },
  action: string,
  details: string,
  at = new Date(),
  onlyIf: Condition = { sql: 'TRUE', params: [] },
) {
  return c.env.DB.prepare(
    `INSERT INTO audit_logs
       (log_id, user_id, email, action, details, timestamp, ip_address, user_agent)
     SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${onlyIf.sql}`,
  ).bind(
    crypto.randomUUID(),
    actor.id,
    actor.email,
    action,
    details,
    at.toISOString(),
    c.req.header('CF-Connecting-IP') ?? null,
    c.req.header('User-Agent')?.slice(0, MAX_USER_AGENT) ?? null,
    ...onlyIf.params,
  );
}

export const auditLog = new Hono<AppEnv>();

auditLog.use(requireUser, requireAdmin);

auditLog.get('/', async (c) => {
  // Migrated events may be stored out of time order (ADR-0012); rowid settles events of one moment
  const { results } = await c.env.DB.prepare(
    `SELECT log_id, email, action, details, timestamp FROM audit_logs
     ORDER BY timestamp DESC, rowid DESC`,
  ).all<AuditEvent>();
  return c.json<AuditLogAnswer>({ events: results });
});
