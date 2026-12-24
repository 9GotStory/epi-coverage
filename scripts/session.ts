import { parseArgs } from 'node:util';
import type { SessionUser } from '../src/shared/auth';
import {
  developerDatabase,
  onCloudflare,
  Refusal,
  runCommand,
  explainingFailure,
} from './developerDatabase.ts';
import { type D1Target, runSql, writeSession } from './syntheticSession.ts';

/**
 * `pnpm session`: signs a synthetic User in to the local or the staging database and shows the cookie to
 * put in a browser (docs/deployment.md, Issue #275). There is no option for production.
 */

const ROLES: readonly string[] = ['user', 'admin', 'superadmin'] satisfies SessionUser['role'][];

const USAGE = `Usage: pnpm session --role <${ROLES.join('|')}> [--facility <5 digits>] [--staging]`;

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

/** A first User made here would stop `FIRST_SUPERADMIN_EMAIL` from working. */
function refuseWithoutUsers(staging: D1Target) {
  const users = onCloudflare(
    () =>
      JSON.parse(runSql(staging, ['--sql', 'SELECT count(*) FROM users']))[0].results
        .rows[0][0] as unknown,
  );
  if (!(Number(users) > 0)) {
    throw new Refusal(
      'The staging database has no Users, and a first one made here would stop FIRST_SUPERADMIN_EMAIL from ' +
        'working. Sign in to staging with that Google account first.',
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
  const target = developerDatabase(staging);
  if (staging) refuseWithoutUsers(target);
  const { id, expiresAt } = explainingFailure(target, () => writeSession(target, user));

  console.log(`Signed in to ${staging ? 'staging' : 'the local database'} as ${user.email}
until ${expiresAt.toLocaleTimeString()}. The cookie is shown only now:

  Name   __Host-epi_session
  Value  ${id}

How to put it in a browser: docs/deployment.md, "Sign in without a Google account".`);
}

runCommand(signIn);
