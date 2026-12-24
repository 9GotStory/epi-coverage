import { type D1Target, runCf } from './syntheticSession.ts';

/** The databases that the developer commands may write to: the local one and staging, never production. */

/** A Cloudflare sign-in that reaches staging also reaches production; only this name keeps them apart. */
const STAGING = 'epi-coverage-staging';

/** Something to tell the developer in place of a stack trace, which would show database ids. */
export class Refusal extends Error {}

/** `cf` puts account and database ids in its errors, so what it said is not repeated here. */
export function onCloudflare<Answer>(ask: () => Answer): Answer {
  try {
    return ask();
  } catch {
    throw new Refusal(
      'Cloudflare did not give a usable answer. Check your sign-in with `pnpm exec cf auth whoami`. If it ' +
        'reaches more than one account, set CLOUDFLARE_ACCOUNT_ID.',
    );
  }
}

export function developerDatabase(staging: boolean): D1Target {
  if (!staging) return { local: true };
  const databases = onCloudflare(
    () => JSON.parse(runCf(['d1', 'list', '--name', STAGING])) as { uuid: string; name: string }[],
  );
  const database = databases.find(({ name }) => name === STAGING); // `--name` only searches
  if (!database) throw new Refusal(`Your Cloudflare account has no database named ${STAGING}.`);
  return { remoteId: database.uuid };
}

/** Runs `write`, and turns its failure into something the developer can act on. */
export function explainingFailure<Answer>(target: D1Target, write: () => Answer): Answer {
  if ('remoteId' in target) return onCloudflare(write);
  try {
    return write();
  } catch (error) {
    const reason = (error as { stderr?: string }).stderr?.trim() || String(error);
    throw new Refusal(
      `The local database refused. Is it up to date (\`pnpm db:migrate:local\`)?\n${reason}`,
    );
  }
}

/** Runs a command, and shows a refusal as text. */
export function runCommand(command: () => void) {
  try {
    command();
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  }
}
