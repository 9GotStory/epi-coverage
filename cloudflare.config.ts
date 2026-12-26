import { bindings, defineConfig, exports, triggers } from 'cf/config';

// A dummy id, so no local build can reach a real database.
const LOCAL_D1_ID = '00000000-0000-4000-8000-000000000000';

function worker(
  name: string,
  appEnv: 'local' | 'staging' | 'production',
  databaseId: string,
  commit: string,
  /** Environments share one account, so each counts its rate limits under numbers of its own. */
  environment: 0 | 1 | 2,
) {
  // Staging has only synthetic data, which `pnpm seed` can write again.
  const hasBackups = appEnv !== 'staging';

  return {
    worker: {
      name,
      compatibilityDate: '2026-04-01',
      compatibilityFlags: ['nodejs_compat'],
      entrypoint: 'src/worker/index.ts',
      observability: { enabled: true },
      assets: {
        notFoundHandling: 'single-page-application' as const,
        runWorkerFirst: ['/api/*'],
      },
      // Cron Triggers count in UTC.
      triggers: [
        // DAILY_SUMMARIES in src/worker/dailySummaries.ts, at 00:10 in Thailand
        triggers.scheduled({ schedule: '10 17 * * *' }),
        triggers.scheduled({ schedule: '0 19 * * *' }), // the OpenData sync, at 02:00 in Thailand
        // DATABASE_BACKUP in src/worker/backup.ts. The dev server cannot load either file if it is imported here
        ...(hasBackups ? [triggers.scheduled({ schedule: '0 20 * * SAT' })] : []),
      ],
      // Runs the sync that a superadmin starts. Its data is only what that run needs.
      exports: { ManualOpenDataSync: exports.durableObject({ storage: 'sqlite' }) },
      env: {
        APP_ENV: bindings.text(appEnv),
        COMMIT: bindings.text(commit),
        DB: bindings.d1({ name: `epi-coverage-${appEnv}`, id: databaseId }),
        // Holds individual-level data: it must never get public access.
        ...(hasBackups && { BACKUPS: bindings.r2({ name: `epi-coverage-${appEnv}-backups` }) }),
        // Counted per IP address. One sign-in makes two requests.
        SIGN_IN_LIMIT: bindings.rateLimit({
          namespace: `23900${environment}`,
          simple: { limit: 20, period: 60 },
        }),
        // Counted per User. One Import makes two requests, each with a whole file to read.
        IMPORT_LIMIT: bindings.rateLimit({
          namespace: `24700${environment}`,
          simple: { limit: 20, period: 60 },
        }),
        GOOGLE_CLIENT_ID: bindings.secret(),
        GOOGLE_CLIENT_SECRET: bindings.secret(),
        // Opens the encrypted ZIP that HDC Data Exchange delivers.
        HDC_ZIP_PASSWORD: bindings.secret(),
        // Production's Users come from the data migration, which needs an empty database (Issue #229).
        ...(appEnv !== 'production' && { FIRST_SUPERADMIN_EMAIL: bindings.secret() }),
      },
    },
  };
}

// The repository is public: database ids come from the environment and are never committed.
function databaseIdFrom(variable: string) {
  const id = process.env[variable];
  if (!id) throw new Error(`Set ${variable} to build for this environment.`);
  return id;
}

export default defineConfig(({ mode }) => {
  // GitHub Actions sets this. /api/health reports it, so a deployment can prove it is live.
  const commit = process.env.GITHUB_SHA ?? 'unknown';

  switch (mode) {
    case 'staging':
      return worker(
        'epi-coverage-staging',
        'staging',
        databaseIdFrom('STAGING_D1_DATABASE_ID'),
        commit,
        1,
      );
    // Named `prod` because Vite builds default to `production`, which must stay local.
    case 'prod':
      return worker(
        'epi-coverage', // the address staff use: epi-coverage.<subdomain>.workers.dev
        'production',
        databaseIdFrom('PROD_D1_DATABASE_ID'),
        commit,
        2,
      );
    case undefined: // cf workers types
    case 'development': // vite dev
    case 'production': // vite build without --mode
    case 'test': // vitest
      return worker('epi-coverage-local', 'local', LOCAL_D1_ID, 'local', 0);
    default:
      throw new Error(`Unknown mode "${mode}". Use "staging" or "prod", or no --mode for local.`);
  }
});
