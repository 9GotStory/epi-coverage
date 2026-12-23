import { env } from 'cloudflare:workers';

/** Synthetic accounts and Sessions, written straight to the local D1. No real person's data. */
export interface SyntheticUser {
  id: string;
  google_id: string;
  email: string;
  name: string;
  hoscode: string;
  role: string;
  status: string;
}

export async function resetAccounts() {
  await env.DB.batch(
    ['sessions', 'audit_logs', 'registrations', 'users', 'facilities'].map((table) =>
      env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
}

export async function givenUser(overrides: Partial<SyntheticUser> = {}): Promise<SyntheticUser> {
  const user = {
    id: 'U-1',
    google_id: 'synthetic-sub-1',
    email: 'staff@example.test',
    name: 'ผู้ทดสอบ จำลอง',
    hoscode: '06422',
    role: 'user',
    status: 'approved',
    ...overrides,
  };
  await env.DB.prepare(
    `INSERT INTO users (id, google_id, email, name, hoscode, role, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, '2026-01-01T00:00:00.000Z')`,
  )
    .bind(user.id, user.google_id, user.email, user.name, user.hoscode, user.role, user.status)
    .run();
  return user;
}

/** Two active Facilities and one that is not, in no particular order. */
export async function givenFacilities() {
  await env.DB.prepare(
    `INSERT INTO facilities (hoscode, hosname, is_active) VALUES
       ('06422', 'รพ.สต. จำลอง', 1), ('06499', 'รพ.สต. ปิดแล้ว', 0), ('00588', 'สสอ. จำลอง', 1)`,
  ).run();
}

async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Returns the `Cookie` header of a browser that holds this Session. */
export async function givenSession(
  userId: string,
  { id = `synthetic-session-of-${userId}`, expiresInMs = 60 * 60 * 1000 } = {},
) {
  const now = Date.now();
  await env.DB.prepare(
    'INSERT INTO sessions (id_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
  )
    .bind(
      await sha256Hex(id),
      userId,
      new Date(now).toISOString(),
      new Date(now + expiresInMs).toISOString(),
    )
    .run();
  return `__Host-epi_session=${id}`;
}
