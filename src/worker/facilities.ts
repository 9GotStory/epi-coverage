import {
  facilityCodeSchema,
  facilityEntrySchema,
  facilitySwitchSchema,
  type FacilitiesAnswer,
  type Facility,
} from '@shared/facilities';
import type { RegistrationFacility } from '@shared/registration';
import { type Context, Hono } from 'hono';
import { requireAdmin, requireUser } from './access';
import { auditEvent } from './auditLog';
import type { AppEnv } from './env';

/** The Facilities in use: a User belongs to one of them. */
export async function activeFacilities(c: Context<AppEnv>) {
  const { results } = await c.env.DB.prepare(
    'SELECT hoscode, hosname FROM facilities WHERE is_active = 1 ORDER BY hoscode',
  ).all<RegistrationFacility>();
  return results;
}

const invalidFacility = (c: Context<AppEnv>, message: string) =>
  c.json({ error: { code: 'INVALID_FACILITY', message } }, 400);

/** Facilities (docs/features.md §1). */
export const facilities = new Hono<AppEnv>();

facilities.use(requireUser);

facilities.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT hoscode, hosname, is_active FROM facilities ORDER BY hoscode',
  ).all<Omit<Facility, 'is_active'> & { is_active: number }>();
  return c.json<FacilitiesAnswer>({
    facilities: results.map((facility) => ({ ...facility, is_active: facility.is_active === 1 })),
  });
});

/** Safe to repeat: a second identical request changes nothing but the Audit Log. */
facilities.put('/:hoscode', requireAdmin, async (c) => {
  const code = facilityCodeSchema.safeParse(c.req.param('hoscode'));
  if (!code.success) return invalidFacility(c, 'A Facility Code is 5 digits.');
  const entry = facilityEntrySchema.safeParse(await c.req.json().catch(() => null));
  if (!entry.success) return invalidFacility(c, 'A Facility needs a name.');
  const hoscode = code.data;
  const { hosname } = entry.data;

  const now = new Date();
  const exists = 'EXISTS (SELECT 1 FROM facilities WHERE hoscode = ?)';
  // The events come first: the insert decides which of the two conditions holds
  await c.env.DB.batch([
    auditEvent(c, c.var.user, 'add_facility', `Added facility ${hoscode} - ${hosname}`, now, {
      sql: `NOT ${exists}`,
      params: [hoscode],
    }),
    auditEvent(
      c,
      c.var.user,
      'update_facility',
      `Updated facility ${hoscode} - ${hosname} (Active: true)`,
      now,
      { sql: exists, params: [hoscode] },
    ),
    c.env.DB.prepare(
      `INSERT INTO facilities (hoscode, hosname, is_active) VALUES (?, ?, 1)
       ON CONFLICT (hoscode) DO UPDATE SET hosname = excluded.hosname, is_active = 1`,
    ).bind(hoscode, hosname),
  ]);
  return c.body(null, 204);
});

facilities.patch('/:hoscode', requireAdmin, async (c) => {
  const change = facilitySwitchSchema.safeParse(await c.req.json().catch(() => null));
  if (!change.success) return invalidFacility(c, 'is_active must be true or false.');
  const { is_active } = change.data;

  const facility = await c.env.DB.prepare(
    'SELECT hoscode, hosname FROM facilities WHERE hoscode = ?',
  )
    .bind(c.req.param('hoscode'))
    .first<Pick<Facility, 'hoscode' | 'hosname'>>();
  if (!facility) {
    return c.json({ error: { code: 'FACILITY_NOT_FOUND', message: 'Facility not found.' } }, 404);
  }

  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE facilities SET is_active = ? WHERE hoscode = ?').bind(
      is_active ? 1 : 0,
      facility.hoscode,
    ),
    auditEvent(
      c,
      c.var.user,
      'update_facility',
      `Updated facility ${facility.hoscode} - ${facility.hosname} (Active: ${is_active})`,
    ),
  ]);
  return c.body(null, 204);
});
