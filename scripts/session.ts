import { parseArgs } from 'node:util';
import type { SessionUser } from '../src/shared/auth';
import { type D1Target, runCf, runSql, writeSession } from './syntheticSession.ts';

/**
 * `pnpm session`: signs a synthetic User in to the local or the staging database and shows the cookie to
 * put in a browser (docs/deployment.md, Issue #275). There is no option for production.
 */

/** A Cloudflare sign-in that reaches staging also reaches production; only this name keeps them apart. */
const STAGING = 'epi-coverage-staging';

const ROLES: readonly string[] = ['user', 'admin', 'superadmin'] satisfies SessionUser['role'][];

const USAGE = `Usage: pnpm session --role <${ROLES.join('|')}> [--facility <5 digits>] [--staging]`;

/** Something to tell the developer in place of a stack trace, which would show database ids. */
class Refusal extends Error {}

function readArguments() {
  try {
    const { values } = parseArgs({
      options: {
        role: { type: 'string' },
        facility: { type: 'string', default: '06422' }, // the synthetic Facility of the tests
        staging: { type: 'boolean', default: false },
      },
    });
    const { role, facility, staging } = values;
    if (role && ROLES.includes(role) && /^\d{5}$/.test(facility))
      return { role, facility, staging };
  } catch {
    // An option that does not exist
  }
  throw new Refusal(USAGE);
}

/** `cf` puts account and database ids in its errors, so what it said is not repeated here. */
function onCloudflare<Answer>(ask: () => Answer): Answer {
  try {
    return ask();
  } catch {
    throw new Refusal(
      'Cloudflare did not give a usable answer. Check your sign-in with `pnpm exec cf auth whoami`. If it ' +
        'reaches more than one account, set CLOUDFLARE_ACCOUNT_ID.',
    );
  }
}

function stagingDatabase(): D1Target {
  const databases = onCloudflare(
    () => JSON.parse(runCf(['d1', 'list', '--name', STAGING])) as { uuid: string; name: string }[],
  );
  const database = databases.find(({ name }) => name === STAGING); // `--name` only searches
  if (!database) throw new Refusal(`Your Cloudflare account has no database named ${STAGING}.`);

  const target = { remoteId: database.uuid };
  const users = onCloudflare(
    () =>
      JSON.parse(runSql(target, ['--sql', 'SELECT count(*) FROM users']))[0].results
        .rows[0][0] as unknown,
  );
  if (!(Number(users) > 0)) {
    throw new Refusal(
      'The staging database has no Users, and a first one made here would stop FIRST_SUPERADMIN_EMAIL from ' +
        'working. Sign in to staging with that Google account first.',
    );
  }
  return target;
}

function writeLocally<Answer>(write: () => Answer): Answer {
  try {
    return write();
  } catch (error) {
    const reason = (error as { stderr?: string }).stderr?.trim() || String(error);
    throw new Refusal(
      `The local database refused. Is it up to date (\`pnpm db:migrate:local\`)?\n${reason}`,
    );
  }
}

function signIn() {
  const { role, facility, staging } = readArguments();
  // One User per Role and Facility Code. A real User's id is a UUID, so this one is never theirs.
  const key = `synthetic-${role}-${facility}`;
  const user = {
    id: key,
    google_id: key,
    email: `${key}@example.test`,
    name: `ผู้ใช้จำลอง ${role}`,
    hoscode: facility,
    role,
    status: 'approved',
  };
  const target: D1Target = staging ? stagingDatabase() : { local: true };
  const write = () => writeSession(target, user);
  const { id, expiresAt } = staging ? onCloudflare(write) : writeLocally(write);

  console.log(`Signed in to ${staging ? 'staging' : 'the local database'} as ${user.email}
until ${expiresAt.toLocaleTimeString()}. The cookie is shown only now:

  Name   __Host-epi_session
  Value  ${id}

How to put it in a browser: docs/deployment.md, "Sign in without a Google account".`);
}

try {
  signIn();
} catch (error) {
  if (!(error instanceof Refusal)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
