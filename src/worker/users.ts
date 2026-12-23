import { roleSchema, type SessionUser } from '@shared/auth';
import {
  approvalStatusSchema,
  userChangeSchema,
  type UserAccount,
  type UsersAnswer,
} from '@shared/users';
import { Hono } from 'hono';
import type { z } from 'zod';
import { requireAdmin, requireUser } from './access';
import { auditEvent, type Condition } from './auditLog';
import type { AppEnv } from './env';
import { activeFacilities } from './facilities';

/** User administration (docs/features.md §1). */
export const users = new Hono<AppEnv>();

users.use(requireUser, requireAdmin);

users.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, email, name, hoscode, role, status FROM users ORDER BY created_at, id',
  ).all<UserAccount>();
  return c.json<UsersAnswer>({ users: results });
});

type Refusal = { status: 400 | 403 | 404 | 409; code: string; message: string };
type Target = Pick<UserAccount, 'id' | 'email' | 'role'>;

const ACCEPTED_VALUES: Record<string, string> = {
  status: approvalStatusSchema.options.join(', '),
  role: roleSchema.options.join(', '),
};

/** Names the wrong field, never the value that was sent. */
function invalidChange(error: z.ZodError): Refusal {
  const field = String(error.issues[0]?.path[0] ?? '');
  const accepted = ACCEPTED_VALUES[field];
  return {
    status: 400,
    code: 'INVALID_CHANGE',
    message: accepted
      ? `Invalid ${field}. Accepted values: ${accepted}.`
      : 'The change could not be read.',
  };
}

/** Who may change whose row (ADR-0013). */
function refusalFor(actor: SessionUser, target: Target): Refusal | null {
  if (target.id === actor.id) {
    return { status: 403, code: 'OWN_ACCOUNT', message: 'You cannot change your own account.' };
  }
  if (actor.role !== 'superadmin' && target.role !== 'user') {
    return {
      status: 403,
      code: 'SUPERADMIN_ONLY',
      message: 'This account can only be changed by a superadmin.',
    };
  }
  return null;
}

/**
 * Holds while both rows still are what `refusalFor` was asked about. Without it, two superadmins could
 * reject each other at the same moment and leave none (ADR-0013).
 */
const stillAllowed = (actor: SessionUser, target: Target): Condition => ({
  sql: `EXISTS (
    SELECT 1 FROM users AS actor JOIN users AS target
    WHERE actor.id = ? AND actor.role = ? AND actor.status = 'approved'
      AND target.id = ? AND target.role = ?
  )`,
  params: [actor.id, actor.role ?? '', target.id, target.role],
});

/** A refusal is of the whole request: it writes nothing, and nothing to the Audit Log. */
users.patch('/:id', async (c) => {
  const refuse = ({ status, code, message }: Refusal) =>
    c.json({ error: { code, message } }, status);
  const actor = c.var.user;

  const request = userChangeSchema.safeParse(await c.req.json().catch(() => null));
  if (!request.success) return refuse(invalidChange(request.error));
  const { status, role, hoscode } = request.data;

  if (role && actor.role !== 'superadmin') {
    return refuse({
      status: 403,
      code: 'ROLE_NEEDS_SUPERADMIN',
      message: 'Only a superadmin may change a Role.',
    });
  }

  const target = await c.env.DB.prepare('SELECT id, email, role FROM users WHERE id = ?')
    .bind(c.req.param('id'))
    .first<Target>();
  if (!target) {
    return refuse({ status: 404, code: 'USER_NOT_FOUND', message: 'User not found.' });
  }
  const refusal = refusalFor(actor, target);
  if (refusal) return refuse(refusal);

  if (hoscode && !(await activeFacilities(c)).some((facility) => facility.hoscode === hoscode)) {
    return refuse({ status: 400, code: 'UNKNOWN_FACILITY', message: 'Unknown facility.' });
  }

  const rights = [status && `status to ${status}`, role && `role to ${role}`].filter(Boolean);
  const events: { action: string; details: string }[] = [];
  if (rights.length > 0) {
    events.push({ action: 'update_user_status', details: rights.join(' and ') });
  }
  if (hoscode) events.push({ action: 'update_user_facility', details: `facility to ${hoscode}` });
  if (events.length === 0) return c.body(null, 204);

  const now = new Date();
  const condition = stillAllowed(actor, target);
  // The events come first: the update may end the condition they are written under
  const results = await c.env.DB.batch([
    ...events.map(({ action, details }) =>
      auditEvent(c, actor, action, `Updated ${target.email} ${details}`, now, condition),
    ),
    c.env.DB.prepare(
      `UPDATE users
       SET status = coalesce(?, status), role = coalesce(?, role), hoscode = coalesce(?, hoscode)
       WHERE id = ? AND ${condition.sql}`,
    ).bind(status ?? null, role ?? null, hoscode ?? null, target.id, ...condition.params),
  ]);
  if (results.at(-1)?.meta.changes === 0) {
    return refuse({
      status: 409,
      code: 'ACCOUNT_CHANGED',
      message: 'An account changed at the same time. Nothing was saved. Please try again.',
    });
  }
  return c.body(null, 204);
});
