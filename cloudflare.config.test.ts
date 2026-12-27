import { afterEach, describe, expect, it, vi } from 'vitest';
import config from './cloudflare.config';

const STAGING_ID = '11111111-1111-4111-8111-111111111111';
const PROD_ID = '22222222-2222-4222-8222-222222222222';

function resolve(mode: string | undefined) {
  if (typeof config !== 'function') throw new Error('expected a config function');
  return config({ mode, isPreview: false });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('cloudflare.config', () => {
  it('gives staging and prod their own Worker and D1 database', () => {
    vi.stubEnv('STAGING_D1_DATABASE_ID', STAGING_ID);
    vi.stubEnv('PROD_D1_DATABASE_ID', PROD_ID);

    expect(resolve('staging')).toMatchObject({
      worker: {
        name: 'epi-coverage-staging',
        env: {
          APP_ENV: { value: 'staging' },
          DB: { type: 'd1', name: 'epi-coverage-staging', id: STAGING_ID },
        },
      },
    });
    expect(resolve('prod')).toMatchObject({
      worker: {
        name: 'epi-coverage',
        env: {
          APP_ENV: { value: 'production' },
          DB: { type: 'd1', name: 'epi-coverage-production', id: PROD_ID },
        },
      },
    });
  });

  it.each(['staging', 'prod'])(
    'regenerates the Dashboard Summaries once a day at 00:10 in Thailand on %s',
    (mode) => {
      vi.stubEnv('STAGING_D1_DATABASE_ID', STAGING_ID);
      vi.stubEnv('PROD_D1_DATABASE_ID', PROD_ID);

      expect(resolve(mode)).toMatchObject({
        worker: {
          triggers: expect.arrayContaining([{ type: 'scheduled', schedule: '10 17 * * *' }]), // in UTC
        },
      });
    },
  );

  it.each(['staging', 'prod'])('syncs OpenData once a day at 02:00 in Thailand on %s', (mode) => {
    vi.stubEnv('STAGING_D1_DATABASE_ID', STAGING_ID);
    vi.stubEnv('PROD_D1_DATABASE_ID', PROD_ID);

    expect(resolve(mode)).toMatchObject({
      worker: {
        triggers: expect.arrayContaining([{ type: 'scheduled', schedule: '0 19 * * *' }]), // in UTC
      },
    });
  });

  it('backs up production alone, on Sunday at 03:00 in Thailand', () => {
    vi.stubEnv('STAGING_D1_DATABASE_ID', STAGING_ID);
    vi.stubEnv('PROD_D1_DATABASE_ID', PROD_ID);
    const backup = { type: 'scheduled', schedule: '0 20 * * SAT' }; // in UTC

    expect(resolve('prod')).toMatchObject({
      worker: {
        triggers: expect.arrayContaining([backup]),
        env: { BACKUPS: { type: 'r2', name: 'epi-coverage-production-backups' } },
      },
    });
    const { worker: staging } = resolve('staging') as {
      worker: { triggers: object[]; env: object };
    };
    expect(staging.triggers).not.toContainEqual(backup);
    expect(staging.env).not.toHaveProperty('BACKUPS');
  });

  it.each(['staging', 'prod'])('has the object that runs a manual OpenData sync on %s', (mode) => {
    vi.stubEnv('STAGING_D1_DATABASE_ID', STAGING_ID);
    vi.stubEnv('PROD_D1_DATABASE_ID', PROD_ID);

    expect(resolve(mode)).toMatchObject({
      worker: { exports: { ManualOpenDataSync: { type: 'durable-object', storage: 'sqlite' } } },
    });
  });

  it('counts every rate limit of every environment on its own', () => {
    vi.stubEnv('STAGING_D1_DATABASE_ID', STAGING_ID);
    vi.stubEnv('PROD_D1_DATABASE_ID', PROD_ID);
    const namespaces = ['staging', 'prod', undefined].flatMap((mode) => {
      const { env } = (resolve(mode) as { worker: { env: Record<string, { namespace?: string }> } })
        .worker;
      return [env.SIGN_IN_LIMIT.namespace, env.IMPORT_LIMIT.namespace];
    });

    expect(namespaces.every((namespace) => /^\d+$/.test(namespace ?? ''))).toBe(true);
    expect(new Set(namespaces).size).toBe(6);
  });

  it.each(['staging', 'prod'])('records the commit a %s build was made from', (mode) => {
    vi.stubEnv('STAGING_D1_DATABASE_ID', STAGING_ID);
    vi.stubEnv('PROD_D1_DATABASE_ID', PROD_ID);
    vi.stubEnv('GITHUB_SHA', 'synthetic-commit');

    expect(resolve(mode)).toMatchObject({
      worker: { env: { COMMIT: { value: 'synthetic-commit' } } },
    });
  });

  it('requires the Google credentials and the ZIP password, and lets only staging make a first superadmin', () => {
    vi.stubEnv('STAGING_D1_DATABASE_ID', STAGING_ID);
    vi.stubEnv('PROD_D1_DATABASE_ID', PROD_ID);
    const secretsOf = (mode: string) => {
      const env = (resolve(mode) as { worker: { env: Record<string, { type?: string }> } }).worker
        .env;
      return Object.keys(env).filter((name) => env[name].type === 'secret');
    };

    expect(secretsOf('staging')).toEqual([
      'GOOGLE_CLIENT_ID',
      'GOOGLE_CLIENT_SECRET',
      'HDC_ZIP_PASSWORD',
      'FIRST_SUPERADMIN_EMAIL',
    ]);
    // Its Users come from the data migration, which needs an empty database (Issue #229)
    expect(secretsOf('prod')).toEqual([
      'GOOGLE_CLIENT_ID',
      'GOOGLE_CLIENT_SECRET',
      'HDC_ZIP_PASSWORD',
    ]);
  });

  it.each([
    ['staging', 'STAGING_D1_DATABASE_ID'],
    ['prod', 'PROD_D1_DATABASE_ID'],
  ])('refuses %s without its database id', (mode, variable) => {
    vi.stubEnv('STAGING_D1_DATABASE_ID', mode === 'staging' ? '' : STAGING_ID);
    vi.stubEnv('PROD_D1_DATABASE_ID', mode === 'prod' ? '' : PROD_ID);

    expect(() => resolve(mode)).toThrow(variable);
  });

  it.each([undefined, 'development', 'production', 'test'])(
    'keeps mode %s local even when real database ids are set',
    (mode) => {
      vi.stubEnv('STAGING_D1_DATABASE_ID', STAGING_ID);
      vi.stubEnv('PROD_D1_DATABASE_ID', PROD_ID);

      expect(resolve(mode)).toMatchObject({
        worker: {
          env: {
            APP_ENV: { value: 'local' },
            DB: { id: '00000000-0000-4000-8000-000000000000' },
          },
        },
      });
    },
  );

  it('refuses a mode it does not know', () => {
    expect(() => resolve('stagin')).toThrow('stagin');
  });
});
