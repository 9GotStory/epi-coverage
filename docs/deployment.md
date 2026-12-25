# Deployment

How the Cloudflare Worker and its D1 database reach staging and production ([ADR-0016](adr/0016-cloudflare-workers-and-d1-platform.md)). The GAS backend is still deployed with `backend/deploy.sh`.

|                    | Staging                              | Production                               |
| ------------------ | ------------------------------------ | ---------------------------------------- |
| Worker name        | `epi-coverage-staging`               | `epi-coverage`                           |
| D1 database name   | `epi-coverage-staging`               | `epi-coverage-production`                |
| Build mode         | `staging`                            | `prod`                                   |
| Workflow           | `deploy-staging.yml`                 | `deploy-production.yml`                  |
| Starts             | On every merge to `main`, or by hand | By hand only                             |
| GitHub Environment | `staging`, `main` only               | `production`, `main` only, with approval |
| Data               | Synthetic only                       | Real                                     |

The Worker name is the first part of the `workers.dev` address, so production is at `epi-coverage.<subdomain>.workers.dev`.

Both Workers run the daily OpenData sync ([spec.md](spec.md) §3.1), so staging also asks MOPH once a day. It fetches aggregates that the Ministry publishes, not synthetic data. A new schedule can take 15 minutes to start working.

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

| Name                     | Environment | Value                                                                                                               |
| ------------------------ | ----------- | ------------------------------------------------------------------------------------------------------------------- |
| `GOOGLE_CLIENT_ID`       | Both        | Client ID of the Google OAuth client                                                                                |
| `GOOGLE_CLIENT_SECRET`   | Both        | Its client secret                                                                                                   |
| `HDC_ZIP_PASSWORD`       | Both        | Production: the password of the encrypted ZIPs from HDC Data Exchange. Staging: one you make up, for synthetic ZIPs |
| `FIRST_SUPERADMIN_EMAIL` | Staging     | Google address that becomes the first `superadmin` while the database has no Users                                  |

Set all of them for an environment before its first deployment, and a new one before the first deployment that needs it; `cloudflare.config.ts` declares them as required. Production has no `FIRST_SUPERADMIN_EMAIL`, because its Users come from the data migration, which needs an empty database.

In a new staging database, sign in with that address before anyone else registers: one registration is enough for the database to have a User, and then nobody becomes `superadmin`. Registration needs an active Facility, and a new database has none: that `superadmin` adds them under **สถานบริการ** on `/admin`.

When HDC Data Exchange changes its ZIP password, every Import of a ZIP is refused with the reason that the stored password does not open it. Run the wizard again to replace `HDC_ZIP_PASSWORD`; no deployment is needed. Until then, administrators can unpack a ZIP themselves and upload the file in it.

Use one Google OAuth client (type **Web application**) per environment. Its only authorized redirect address is `$APP_URL/api/auth/google/callback`.

## Deploy

**Staging:** merge to `main`.

**Production:** only the Product Owner decides this.

1. Check on staging that the current `main` works.
2. Start **Deploy Production** on `main` from the Actions tab, or run `gh workflow run deploy-production.yml --repo 9GotStory/epi-coverage --ref main`.
3. When the Verification Gate has passed, GitHub asks for approval. Check the commit, then approve.

Both workflows run the same steps and stop at the first failure: the Verification Gate, a build for that environment, D1 migrations, the deployment, and a health check that `/api/health` reports this commit, the right environment and a connected database.

Migrations run before the new code is live, so the old code must keep working with the new schema: add first, and remove in a later release. If the deployment fails after the migrations, they stay applied.

## Sign in without a Google account

To check a screen as any Role, let a command sign a synthetic User in and put its cookie in your browser:

```bash
pnpm session --role admin             # local database
pnpm session --role user --staging    # staging database
```

The Role is `user`, `admin` or `superadmin`. Add `--facility` for a Facility Code other than `06422`. The Session lasts 1 hour. Each Role and Facility Code has one User, for example `synthetic-admin-06422@example.test`, which is how the User list and the Audit Log show it. Running the command again resets that User and changes no other. The Audit Log records what the User does, but not this sign-in. The command does not add the Facility: do that under **สถานบริการ** on `/admin`.

- **Local** needs an up-to-date database: `pnpm db:migrate:local`. In an empty one, the synthetic User is the first User, so `FIRST_SUPERADMIN_EMAIL` no longer works there; use `--role superadmin` instead.
- **Staging** uses your own Cloudflare sign-in (`pnpm exec cf auth login`). That sign-in may also reach production, so the command writes only to a database named `epi-coverage-staging`, and only if it already has a User ([why](#worker-secrets)). There is no option for production. Without access to Cloudflare, sign in with Google and ask for approval.

The command shows the cookie once. Anyone who has it is signed in as that User, so do not share it, save it or type it into a shell, which keeps a history.

To put it in Chrome or Edge, use a private window, so that your own sign-in stays as it is:

1. Open the app and, in DevTools, go to **Application → Cookies** and select its address.
2. Double-click the empty row under **Name**. Enter `x` as the name and the value the command showed. The browser refuses the real name until step 4.
3. Double-click the cell under **Secure**, tick the box and press Enter. Do the same under **HttpOnly**.
4. Double-click `x`, replace it with `__Host-epi_session`, press Enter and reload the page.

To change to another User later, replace only the value.

## Synthetic records

A new local or staging database has no Individual EPI Records. This command writes synthetic ones without an Import:

```bash
pnpm seed              # local database
pnpm seed --staging    # staging database
```

It writes 8 or 9 children for each Age Group, for the current Fiscal Year and the one before it, together with the As-of Date and, if they do not exist, the Facilities `06422` and `00002`. For another pair of years add `--fiscal-year`, which names the later one. The family name of a child says what the child stands for, such as `ขาดเข็ม` (a missing dose) or `ผลขัดกัน` (an HDC Result Mismatch). `เกิดปลายปี` was born at the end of the birth range: not due for the later doses when the Fiscal Year begins, and missing them as they fall due. Running the command again replaces its own children and changes no other record.

The pages also need Vaccine Rules: as an `admin`, choose the year under **จัดการเกณฑ์วัคซีน** on `/admin` and create the default rules.

The command reaches staging in the same way as `pnpm session`, and there is no option for production. Apply the migrations first: `pnpm db:migrate:local`, or a deployment to staging.

## Which commit is deployed

Ask the running Worker. `/api/health` reports the commit it was built from:

```bash
curl --silent "$APP_URL/api/health"
```

For history, open the Worker in the Cloudflare dashboard and select **Deployments**. Each version's message is the full commit hash. GitHub lists who started and approved each run under **Actions**. A run that failed at the health check has still deployed its commit.

## Go back

Revert the commit on `main` and deploy again. This does not undo a migration. For damaged data, D1 Time Travel can restore the whole database to an earlier moment; everything written since then is lost.
