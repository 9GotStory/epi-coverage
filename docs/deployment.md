# Deployment

How the Cloudflare Worker and its D1 database reach staging and production ([ADR-0016](adr/0016-cloudflare-workers-and-d1-platform.md)). The GAS backend is still deployed with `backend/deploy.sh`.

|                             | Staging                              | Production                               |
| --------------------------- | ------------------------------------ | ---------------------------------------- |
| Worker and D1 database name | `epi-coverage-staging`               | `epi-coverage-production`                |
| Build mode                  | `staging`                            | `prod`                                   |
| Workflow                    | `deploy-staging.yml`                 | `deploy-production.yml`                  |
| Starts                      | On every merge to `main`, or by hand | By hand only                             |
| GitHub Environment          | `staging`, `main` only               | `production`, `main` only, with approval |
| Data                        | Synthetic only                       | Real                                     |

Both workflows do nothing until the repository variable `ENABLE_CLOUDFLARE_DEPLOY` is `true`.

## Provision an environment

Run the wizard once for each environment, staging first:

```bash
pnpm install
scripts/provision.sh staging
scripts/provision.sh production
```

You need `gh` signed in as an administrator of the repository, `jq`, and a Cloudflare sign-in that may create API tokens. The wizard creates the D1 database and a placeholder Worker, walks you through creating the API token, sets up the GitHub Environment, sets Worker secrets, and turns on deployments. It never starts a production deployment.

Run it again to replace an expired token or to change a Worker secret. It keeps an existing database and Worker, and offers to keep the stored token. It never shows a secret, saves one on your computer or adds one to the repository.

Run it for production signed in to GitHub as the Product Owner, because that account becomes the only approver. GitHub lets repository administrators bypass the approval unless **Allow administrators to bypass configured protection rules** is off in the settings of the `production` Environment.

## Where each value lives

| Value                                             | Place                                |
| ------------------------------------------------- | ------------------------------------ |
| `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`   | GitHub Environment secret            |
| `STAGING_D1_DATABASE_ID` or `PROD_D1_DATABASE_ID` | GitHub Environment secret            |
| `APP_URL`, the `workers.dev` address              | GitHub Environment variable          |
| `ENABLE_CLOUDFLARE_DEPLOY`                        | GitHub repository variable           |
| Secrets the running app reads, listed below       | Worker secret, never a GitHub secret |

The database id is not a credential. It is a GitHub secret because workflow logs of a public repository are public, and GitHub hides secrets in them. `APP_URL` does appear in those logs.

Each environment has its own token with two permissions: `Editor` on its own Worker, and `D1 Edit`. Cloudflare cannot limit D1 access to one database, so **the staging token can also reach the production database**. Treat both tokens as production credentials.

### Worker secrets

| Name                     | Environment | Value                                                                              |
| ------------------------ | ----------- | ---------------------------------------------------------------------------------- |
| `GOOGLE_CLIENT_ID`       | Both        | Client ID of the Google OAuth client                                               |
| `GOOGLE_CLIENT_SECRET`   | Both        | Its client secret                                                                  |
| `FIRST_SUPERADMIN_EMAIL` | Staging     | Google address that becomes the first `superadmin` while the database has no Users |

Set all of them for an environment before its first deployment; `cloudflare.config.ts` declares them as required. Production has no `FIRST_SUPERADMIN_EMAIL`, because its Users come from the data migration, which needs an empty database.

In a new staging database, sign in with that address before anyone else registers: one registration is enough for the database to have a User, and then nobody becomes `superadmin`. Registration needs an active Facility, and a new database has none: that `superadmin` adds them under **สถานบริการ** on `/admin`.

Use one Google OAuth client (type **Web application**) per environment. Its only authorized redirect address is `$APP_URL/api/auth/google/callback`.

## Deploy

**Staging:** merge to `main`.

**Production:** only the Product Owner decides this.

1. Check on staging that the current `main` works.
2. Start **Deploy Production** on `main` from the Actions tab, or run `gh workflow run deploy-production.yml --repo 9GotStory/epi-coverage --ref main`.
3. When the Verification Gate has passed, GitHub asks for approval. Check the commit, then approve.

Both workflows run the same steps and stop at the first failure: the Verification Gate, a build for that environment, D1 migrations, the deployment, and a health check that `/api/health` reports this commit, the right environment and a connected database.

Migrations run before the new code is live, so the old code must keep working with the new schema: add first, and remove in a later release. If the deployment fails after the migrations, they stay applied.

## Which commit is deployed

Ask the running Worker. `/api/health` reports the commit it was built from:

```bash
curl --silent "$APP_URL/api/health"
```

For history, open the Worker in the Cloudflare dashboard and select **Deployments**. Each version's message is the full commit hash. GitHub lists who started and approved each run under **Actions**. A run that failed at the health check has still deployed its commit.

## Go back

Revert the commit on `main` and deploy again. This does not undo a migration. For damaged data, D1 Time Travel can restore the whole database to an earlier moment; everything written since then is lost.
