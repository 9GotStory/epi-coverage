import type { Context } from 'hono';
import type { AppEnv } from './env';

/** Longer than any real browser sends; a client chooses this text freely. */
const MAX_USER_AGENT = 512;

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
) {
  return c.env.DB.prepare(
    `INSERT INTO audit_logs
       (log_id, user_id, email, action, details, timestamp, ip_address, user_agent)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    crypto.randomUUID(),
    actor.id,
    actor.email,
    action,
    details,
    at.toISOString(),
    c.req.header('CF-Connecting-IP') ?? null,
    c.req.header('User-Agent')?.slice(0, MAX_USER_AGENT) ?? null,
  );
}
