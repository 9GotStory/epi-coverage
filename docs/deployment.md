# Deployment

How the Cloudflare Worker and its D1 database reach staging and production ([ADR-0016](adr/0016-cloudflare-workers-and-d1-platform.md)).

|                    | Staging                              | Production                                  |
| ------------------ | ------------------------------------ | ------------------------------------------- |
| Worker name        | `epi-coverage-staging`               | `epi-coverage`                              |
| D1 database name   | `epi-coverage-staging`               | `epi-coverage-production`                   |
| Build mode         | `staging`                            | `prod`                                      |
| Workflow           | `deploy-staging.yml`                 | `deploy-production.yml`                     |
| Starts             | On every merge to `main`, or by hand | By hand only                                |
| GitHub Environment | `staging`, `main` only               | `production`, `main` only, with approval    |
| Data               | Synthetic only                       | Real                                        |
| Weekly backup      | None                                 | R2 bucket `epi-coverage-production-backups` |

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

You need `gh` signed in as an administrator of the repository, `jq`, and a Cloudflare sign-in that may create API tokens. The wizard creates the D1 database, a placeholder Worker and, for production, the R2 bucket for [backups](#backups), walks you through creating the API token, sets up the GitHub Environment, sets Worker secrets, and turns on deployments. It never starts a production deployment.

Run it again to replace an expired token or to change a Worker secret. It keeps an existing database, bucket and Worker, and offers to keep the stored token. It never shows a secret, saves one on your computer or adds one to the repository.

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

Neither token can reach R2. The workflows deploy with `--provision=false`, because `cf` would otherwise look for the bucket and be refused. If the bucket does not exist, the deployment fails: run the wizard.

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

Use one Google OAuth client (type **Web application**) per environment. Its only authorized redirect address is `$APP_URL/api/auth/google/callback`. The wizard asks whether it is saved, and lists it at the end if it is not.

## Move the data from Google Sheets

Only the Product Owner decides this. It happens once, after production is [provisioned](#provision-an-environment) and before its first deployment. This wizard takes the spreadsheet of the old app, exported as `.xlsx`, and moves it into the empty production database:

```bash
scripts/migrate-sheets.sh
```

You need `jq` and a Cloudflare sign-in. The wizard reads the export on your computer and asks before it writes. `cf` cannot import a large file yet, so the wizard uses Wrangler for that step, with a sign-in of its own. The import happens completely or not at all. For a rehearsal, create another empty D1 database and pass its name to the wizard; with real data in it, treat it like production and delete it afterwards. The wizard refuses `epi-coverage-staging`.

**The export holds individual-level data.** Keep it in a private folder outside this repository, and delete it when you no longer need it. Git ignores every `.xlsx` file here.

The wizard writes nothing if, among other things:

- a Facility Code lost a leading zero;
- a date or a time is no longer one, or a text may have been cut off;
- an Import Undo is unfinished;
- the metric keys of the Vaccine Rules are missing or used twice;
- a Coverage Goal is not a number from 0 to 100;
- the database would refuse a row;
- any table of the database has a row.

It lists each problem by sheet, row and column, never by value. Correct the spreadsheet, export it again and repeat. You can also check an export at any time, long before the move, without a sign-in:

```bash
node scripts/migrateSheets.ts check /path/to/private/folder/export.xlsx
```

Sessions and AI values are not moved. Uploads that never finished move to `legacy_import_receipts` as history, not as Batches ([schema.md](schema.md) §2.3).

At the end, the wizard reads every row back from D1 and compares its SHA-256 hash with that of the row it planned from the spreadsheet. The report says `RESULT: MATCH` or `RESULT: MISMATCH`, and is also saved beside the export. It has counts only, so it may go into a public issue. After a `MISMATCH`, do not deploy: create a new empty database and start again.

Run the wizard again on a database that has data to repeat only the comparison. It matches only until the app writes something.

## Deploy

**Staging:** merge to `main`.

**Production:** only the Product Owner decides this.

1. Check on staging that the current `main` works.
2. Start **Deploy Production** on `main` from the Actions tab, or run `gh workflow run deploy-production.yml --repo 9GotStory/epi-coverage --ref main`.
3. When the Verification Gate has passed, GitHub asks for approval. Check the commit, then approve.

After the first deployment of an environment, open its sign-in page and select the Google sign-in once: the health check does not cover it. If Google answers `redirect_uri_mismatch`, the OAuth client does not have the [redirect address](#worker-secrets) of that environment. Add it exactly, under **Authorized redirect URIs** and not under **Authorized JavaScript origins**. Google can take from some minutes to some hours to apply it, and no new deployment is needed.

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

Revert the commit on `main` and deploy again. This does not undo a migration. For damaged data, D1 Time Travel can restore the whole database to any moment of the last 30 days; everything written since then is lost. For anything older, or if the database itself is gone, use a [backup](#restore-a-backup).

## Backups

Production writes its whole database to the R2 bucket `epi-coverage-production-backups` every Sunday at 03:00 in Thailand, and keeps the 12 most recent files. Each is named after its day, for example `weekly/2026-12-27.sql.gz`, and holds the SQL that builds the database again: the schema and every row of every table.

**The files hold individual-level data.** Never turn on the `r2.dev` address of the bucket or connect a domain to it. The wizard stops if it finds either. Never copy a file into this repository, staging or a local development database.

The Audit Log has one `backup_database` event for each run, by `Cron`:

| `status`  | Meaning                                                                                                                                                                                                                                                                                                                                   |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `success` | `file` was written. `rows` counts the rows of each table. `too_long` is normally 0; it counts rows that the file has but D1 cannot import, because one statement may have only 100,000 bytes. Put those in [with bound values](https://developers.cloudflare.com/d1/best-practices/import-export-data/#resolve-statement-too-long-error). |
| `failure` | `step` says where: `read_database`, `write_file` or `delete_old_backups`. Older backups are kept, and after `delete_old_backups` the new one is there too. The cause is in the logs of the Worker.                                                                                                                                        |

No event on a Sunday also means that there is no backup. Nobody is notified, but a `superadmin` sees a warning on `/admin` when the latest run failed or when there has been no new backup for more than 8 days. The tab **ประวัติการใช้งาน** shows when the last one was made. An `admin` sees neither, only the events in the Audit Log.

### Restore a backup

Only the Product Owner decides this. The backup goes into a new database, so the damaged one stays as it is until you are sure. Everything written after the backup is lost, also a Role or an Approval Status that was taken away since: check the User list afterwards. Try steps 1 to 4 once after the first backup, then delete the new database and the files.

1. Download the file to a private folder outside this repository. Run `cf` as `pnpm exec cf` in the repository, and write to the full path of that folder:

   ```bash
   pnpm exec cf r2 objects list --bucket-name epi-coverage-production-backups
   pnpm exec cf r2 objects get weekly/2026-12-27.sql.gz \
     --bucket-name epi-coverage-production-backups > /path/to/private/folder/backup.sql.gz
   gunzip /path/to/private/folder/backup.sql.gz
   ```

2. Create an empty database with a new name, and note its id:

   ```bash
   pnpm exec cf d1 create --name epi-coverage-production-2 --primary-location-hint apac
   ```

3. Import the file. `cf` cannot import a large file yet, so this uses Wrangler, which asks you to sign in to Cloudflare. Run it in the private folder:

   ```bash
   pnpm dlx wrangler login
   pnpm dlx wrangler d1 execute epi-coverage-production-2 --remote --file=backup.sql
   ```

4. Compare the number of rows with `rows` in the `backup_database` event of that day, for example:

   ```bash
   pnpm exec cf d1 query <new database id> --sql "SELECT count(*) FROM epi_records"
   ```

5. On `main`, put the new name into `cloudflare.config.ts` and into `DATABASE` in `scripts/provision.sh`. The wizard finds the database by its name, and would otherwise point production back to the damaged one.
6. Point production to the new database, then start and approve a [production deployment](#deploy). It also applies the migrations that are newer than the backup.

   ```bash
   gh secret set PROD_D1_DATABASE_ID --env production --repo 9GotStory/epi-coverage
   ```

7. Delete the downloaded files, and run `pnpm dlx wrangler logout`.
