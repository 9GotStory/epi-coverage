import {
  registrationRequestSchema,
  type RegistrationAnswer,
  type RegistrationFacility,
} from '@shared/registration';
import { type Context, Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { auditEvent } from './auditLog';
import type { AppEnv } from './env';
import { hashOf, HOST_COOKIE, randomToken } from './session';

/**
 * Registration (docs/features.md §1). Between the Google callback and the choice of a Facility, D1 holds
 * who Google says the person is, and the browser holds a random id. Nothing else exists until they choose.
 */

const REGISTRATION_COOKIE = 'epi_registration';
const REGISTRATION_SECONDS = 10 * 60;

/** Who the person is, as Google reported it. */
type Person = { google_id: string; email: string; name: string };

/** The statement that removes every registration nobody finished in time. */
export function deleteExpiredRegistrations(c: Context<AppEnv>, now: Date) {
  return c.env.DB.prepare('DELETE FROM registrations WHERE expires_at <= ?').bind(
    now.toISOString(),
  );
}

/** Holds the person until they choose a Facility. A new sign-in of the same Google account replaces it. */
export async function holdRegistration(c: Context<AppEnv>, person: Person) {
  const id = randomToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + REGISTRATION_SECONDS * 1000).toISOString();
  await c.env.DB.batch([
    deleteExpiredRegistrations(c, now),
    c.env.DB.prepare(
      `INSERT OR REPLACE INTO registrations (google_id, id_hash, email, name, expires_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).bind(person.google_id, await hashOf(id), person.email, person.name, expiresAt),
  ]);
  setCookie(c, REGISTRATION_COOKIE, id, { ...HOST_COOKIE, maxAge: REGISTRATION_SECONDS });
}

/** This browser no longer registers anyone, for example because someone else signed in with it. */
export function forgetRegistration(c: Context<AppEnv>) {
  deleteCookie(c, REGISTRATION_COOKIE, HOST_COOKIE);
}

async function heldPerson(c: Context<AppEnv>) {
  const id = getCookie(c, REGISTRATION_COOKIE, 'host');
  if (!id) return null;
  return c.env.DB.prepare(
    'SELECT google_id, email, name FROM registrations WHERE id_hash = ? AND expires_at > ?',
  )
    .bind(await hashOf(id), new Date().toISOString())
    .first<Person>();
}

async function activeFacilities(c: Context<AppEnv>) {
  const { results } = await c.env.DB.prepare(
    'SELECT hoscode, hosname FROM facilities WHERE is_active = 1 ORDER BY hoscode',
  ).all<RegistrationFacility>();
  return results;
}

async function hasAccount(c: Context<AppEnv>, googleId: string) {
  const row = await c.env.DB.prepare('SELECT 1 FROM users WHERE google_id = ?')
    .bind(googleId)
    .first();
  return row !== null;
}

export const registration = new Hono<AppEnv>();

registration.get('/', async (c) => {
  const person = await heldPerson(c);
  return c.json<RegistrationAnswer>({
    registration: person && { facilities: await activeFacilities(c) },
  });
});

/** Every refusal writes nothing. Role and Approval Status are never the caller's to say (Issue #72). */
registration.post('/', async (c) => {
  const person = await heldPerson(c);
  if (!person) {
    return c.json(
      {
        error: {
          code: 'REGISTRATION_ENDED',
          message: 'This registration has ended. Please sign in with Google again.',
        },
      },
      409,
    );
  }

  const request = registrationRequestSchema.safeParse(await c.req.json().catch(() => null)).data;
  const facility = (await activeFacilities(c)).find(({ hoscode }) => hoscode === request?.hoscode);
  if (!facility) {
    return c.json({ error: { code: 'UNKNOWN_FACILITY', message: 'Unknown facility.' } }, 400);
  }

  const account = { id: crypto.randomUUID(), email: person.email };
  const now = new Date();
  try {
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO users (id, google_id, email, name, hoscode, role, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'user', 'pending', ?)`,
      ).bind(
        account.id,
        person.google_id,
        person.email,
        person.name,
        facility.hoscode,
        now.toISOString(),
      ),
      auditEvent(c, account, 'create_user', `Registered into Facility ${facility.hoscode}`, now),
      c.env.DB.prepare('DELETE FROM registrations WHERE google_id = ?').bind(person.google_id),
    ]);
  } catch (error) {
    // `google_id` is unique, so of two requests at once the second fails here and writes nothing
    if (!(await hasAccount(c, person.google_id))) throw error;
    return c.json(
      {
        error: {
          code: 'ALREADY_REGISTERED',
          message: 'This Google account is already registered.',
        },
      },
      409,
    );
  }

  forgetRegistration(c);
  return c.body(null, 204);
});
