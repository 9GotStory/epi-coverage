import type { SignInProblem } from '@shared/auth';
import { type Context, Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { z } from 'zod';
import { auditEvent } from './auditLog';
import type { AppEnv } from './env';
import { deleteExpiredRegistrations, forgetRegistration, holdRegistration } from './registration';
import { base64Url, HOST_COOKIE, newSession, randomToken } from './session';

/** Sign-in with Google: Authorization Code with PKCE (ADR-0017). The browser never sees a Google token. */

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const PROFILE_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const GOOGLE_TIMEOUT_MS = 10_000;

/** The District Office (docs/features.md §1). */
const DISTRICT_OFFICE = '00588';

/** What this browser must bring back from Google. It lives in an `HttpOnly` cookie, not in D1. */
const ATTEMPT_COOKIE = 'epi_signin';
const ATTEMPT_SECONDS = 10 * 60;
const attemptSchema = z.object({ state: z.string(), verifier: z.string(), returnTo: z.string() });

const profileSchema = z.object({
  sub: z.string().min(1),
  email: z.string().default(''),
  email_verified: z.boolean().default(false),
  name: z.string().default(''),
});
type GoogleProfile = z.infer<typeof profileSchema>;

type Account = { id: string; email: string; status: string };

const ownOrigin = (c: Context<AppEnv>) => new URL(c.req.url).origin;
const callbackUrl = (c: Context<AppEnv>) => `${ownOrigin(c)}/api/auth/google/callback`;

/** `returnTo` lets the person try again and still reach the page they wanted. */
function refuse(c: Context<AppEnv>, problem: SignInProblem, returnTo = '') {
  const query = new URLSearchParams({ signin: problem, ...(returnTo && { returnTo }) });
  return c.redirect(`${ownOrigin(c)}/login?${query}`);
}

/** The absolute address of a page of this app; anything else becomes the dashboard. */
function pageOfThisApp(c: Context<AppEnv>, returnTo: string) {
  const origin = ownOrigin(c);
  const page = URL.parse(returnTo || '/dashboard', origin);
  return page?.origin === origin ? page.href : `${origin}/dashboard`;
}

export const googleSignIn = new Hono<AppEnv>();

googleSignIn.use(async (c, next) => {
  const key = c.req.header('CF-Connecting-IP') ?? 'unknown';
  const { success } = await c.env.SIGN_IN_LIMIT.limit({ key });
  if (!success) return refuse(c, 'too_many');
  await next();
});

googleSignIn.get('/', async (c) => {
  if (!c.env.GOOGLE_CLIENT_ID || !c.env.GOOGLE_CLIENT_SECRET) {
    console.error('Sign-in: GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET is not set');
    return refuse(c, 'failed');
  }

  const attempt = {
    state: randomToken(),
    verifier: randomToken(),
    returnTo: c.req.query('returnTo') ?? '',
  };
  setCookie(c, ATTEMPT_COOKIE, JSON.stringify(attempt), {
    ...HOST_COOKIE,
    maxAge: ATTEMPT_SECONDS,
  });

  const challenge = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(attempt.verifier),
  );
  const query = new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID,
    redirect_uri: callbackUrl(c),
    response_type: 'code',
    scope: 'openid email profile',
    state: attempt.state,
    code_challenge: base64Url(new Uint8Array(challenge)),
    code_challenge_method: 'S256',
  });
  return c.redirect(`${AUTHORIZE_URL}?${query}`);
});

googleSignIn.get('/callback', async (c) => {
  const attempt = readAttempt(c);
  deleteCookie(c, ATTEMPT_COOKIE, HOST_COOKIE); // one use only

  const { code, state } = c.req.query();
  if (!attempt || !code || state !== attempt.state) return refuse(c, 'failed', attempt?.returnTo);
  forgetRegistration(c); // whoever used this browser before

  try {
    const profile = await profileFromGoogle(c, code, attempt.verifier);
    if (!profile) return refuse(c, 'failed', attempt.returnTo);

    const account =
      (await findAccount(c, profile.sub)) ?? (await createFirstSuperadmin(c, profile));
    if (!account) {
      await holdRegistration(c, {
        google_id: profile.sub,
        email: profile.email,
        name: profile.name,
      });
      return c.redirect(`${ownOrigin(c)}/setup`);
    }
    if (account.status !== 'approved') return await refuseAccount(c, account);

    await signIn(c, account);
    return c.redirect(pageOfThisApp(c, attempt.returnTo));
  } catch (error) {
    console.error('Sign-in failed', error);
    return refuse(c, 'failed', attempt.returnTo);
  }
});

function readAttempt(c: Context<AppEnv>) {
  try {
    return attemptSchema.parse(JSON.parse(getCookie(c, ATTEMPT_COOKIE, 'host') ?? ''));
  } catch {
    return null;
  }
}

/**
 * Google answers the code only to the holder of the client secret and the verifier, so the access
 * token it returns was issued to this app. It is used once, here, and never stored.
 */
async function profileFromGoogle(
  c: Context<AppEnv>,
  code: string,
  verifier: string,
): Promise<GoogleProfile | null> {
  const token = await fetch(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: callbackUrl(c),
      client_id: c.env.GOOGLE_CLIENT_ID,
      client_secret: c.env.GOOGLE_CLIENT_SECRET,
      code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
  });
  if (!token.ok) {
    console.error(`Sign-in: Google refused the code with status ${token.status}`);
    return null;
  }
  const { access_token } = z.object({ access_token: z.string() }).parse(await token.json());

  const profile = await fetch(PROFILE_URL, {
    headers: { Authorization: `Bearer ${access_token}` },
    signal: AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
  });
  if (!profile.ok) {
    console.error(`Sign-in: Google refused the profile with status ${profile.status}`);
    return null;
  }
  return profileSchema.parse(await profile.json());
}

function findAccount(c: Context<AppEnv>, googleId: string) {
  return c.env.DB.prepare('SELECT id, email, status FROM users WHERE google_id = ?')
    .bind(googleId)
    .first<Account>();
}

/** In an empty database, the configured address becomes the first `superadmin`; nobody else does. */
async function createFirstSuperadmin(
  c: Context<AppEnv>,
  profile: GoogleProfile,
): Promise<Account | null> {
  const configured = c.env.FIRST_SUPERADMIN_EMAIL?.toLowerCase();
  if (!configured || !profile.email_verified || profile.email.toLowerCase() !== configured) {
    return null;
  }

  // One statement checks and writes, so two sign-ins at once cannot both find the table empty
  const account = await c.env.DB.prepare(
    `INSERT INTO users (id, google_id, email, name, hoscode, role, status, created_at)
     SELECT ?, ?, ?, ?, ?, 'superadmin', 'approved', ?
     WHERE NOT EXISTS (SELECT 1 FROM users)
     RETURNING id, email, status`,
  )
    .bind(
      crypto.randomUUID(),
      profile.sub,
      profile.email,
      profile.name,
      DISTRICT_OFFICE,
      new Date().toISOString(),
    )
    .first<Account>();
  if (!account) return null;

  await auditEvent(c, account, 'create_user', 'Created the first superadmin').run();
  return account;
}

async function refuseAccount(c: Context<AppEnv>, account: Account) {
  await auditEvent(
    c,
    account,
    'login_refused',
    `Sign-in refused: Approval Status is "${account.status}"`,
  ).run();
  if (account.status === 'pending') return c.redirect(`${ownOrigin(c)}/pending`);
  // Only `rejected` is named to the person; any other stored value was decided by nobody (Issue #175)
  return refuse(c, account.status === 'rejected' ? 'rejected' : 'invalid_status');
}

async function signIn(c: Context<AppEnv>, account: Account) {
  const now = new Date();
  const session = await newSession(c, account.id, now);
  await c.env.DB.batch([
    ...session.statements,
    deleteExpiredRegistrations(c, now),
    c.env.DB.prepare('UPDATE users SET last_login = ? WHERE id = ?').bind(
      now.toISOString(),
      account.id,
    ),
    auditEvent(c, account, 'login', 'Signed in with Google', now),
  ]);
  session.sendCookie();
}
