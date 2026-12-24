import type { FacilitiesAnswer, Facility } from '@shared/facilities';
import type { RegistrationFacility } from '@shared/registration';
import { type Context, Hono } from 'hono';
import { requireUser } from './access';
import type { AppEnv } from './env';

/** The Facilities in use: a User belongs to one of them. */
export async function activeFacilities(c: Context<AppEnv>) {
  const { results } = await c.env.DB.prepare(
    'SELECT hoscode, hosname FROM facilities WHERE is_active = 1 ORDER BY hoscode',
  ).all<RegistrationFacility>();
  return results;
}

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
