# ADR-0016: Run EPI Coverage on One Cloudflare Worker with D1

* Status: Accepted
* Date: 2026-12-23
* Recorded retrospectively: no
* Supersedes: ADR-0001
* Superseded by: none

## Context

ADR-0001 kept Google Apps Script (GAS) as the backend and Google Sheets as the store. That platform causes the system's hardest problems (Issue #229):

* Sheets has no transactions, so an Import or an Import Undo can stop half-way. ADR-0010, ADR-0011 and ADR-0012 exist to repair that.
* The API cannot use HTTP methods, status codes or cookies, so the browser holds the Session credential and supplies its own IP address for the Audit Log.
* The browser computes Dashboard Summaries and the backend stores them unchecked.
* There is no staging environment and no record of which commit is deployed.

The system has only test users, so the platform can be replaced without running two systems side by side.

## Decision

1. **One Cloudflare Worker serves the single-page app and the API.** Requests to `/api/*` go to the Worker code; every other path is a static asset or the app itself.
2. **Cloudflare D1 is the only data store.** Its schema changes only through the numbered SQL files in `migrations/`, applied in order.
3. **The repository is one pnpm package** in the layout of `9GotStory/react-cf-d1-starter-template`: `src/worker/`, `src/client/`, and `src/shared/` for code both sides use. The frontend moved from `frontend/src/` to `src/client/` unchanged and keeps its Feature-Sliced Design layers. Older documents and ADRs that name `frontend/src/…` mean `src/client/…`.
4. **Two deployed environments, `staging` and `prod`**, are modes of `cloudflare.config.ts`, each with its own Worker and D1 database. The default modes of Vite and Vitest are local, and any other mode is refused. Real data exists only in production.
5. **No account id or database id is committed**, because the repository is public. A `staging` or `prod` build reads its database id from the environment and fails without it.

The move happens one ticket at a time. Until a behaviour is ported, the app keeps calling the GAS backend for it, and `backend/` stays in the repository with its tests. While GAS is deployed, its platform constraints in `AGENTS.md` still apply to `backend/`.

## Rationale

* A D1 batch is one transaction, which removes the cause of half-written Imports instead of repairing it.
* One Worker for app and API gives one origin: no CORS, `HttpOnly` cookies are possible, and app and API are always the same version.
* A Worker runs TypeScript, so the vaccine rule engine and the request and response shapes can each exist once, in `src/shared/`.
* Tests run the real Worker app against a real local D1, offline and without an account.

## Consequences

* Workers and D1 limits now shape the design, such as 100 columns per table and 100 bound parameters per query.
* A Worker's clock is UTC. Code that needs a Thai calendar day must ask for one explicitly.
* `cf` commands act on the remote account unless `--local` is passed.
* Cloudflare Pages stops being the host. Its automatic builds must be off before this layout reaches `main`, because the Pages project is set up for the old `frontend/` folder (Issue #231).
* The ADRs about GAS mechanisms (ADR-0010, ADR-0011, ADR-0012) hold until the ticket that ports the behaviour supersedes them.
* ADR-0004 and ADR-0006 name GAS and the `vaccine_rules` sheet. Their decisions stay in force on the new platform: paced, bounded OpenData retries, and staff-owned rules as the primary source. Only the place that carries them out changes when each is ported.
* The Vite root is now the repository root, which also holds untracked health datasets. The dev server may serve only the app's own folders.

## Alternatives Considered

* **Stay on GAS and Sheets.** Rejected: the problems above come from the platform.
* **Keep Cloudflare Pages for the app and add a separate API Worker.** Rejected, as in the starter template: two deployments and two origins for one small system.
* **Run GAS and the Worker in parallel for users.** Rejected: there are no real users to protect, and two stores would have to be kept in step.

## References

* Issue #229 (specification), Issue #233
* `../../cloudflare.config.ts`, `../../migrations/`
* `../spec.md` §1
* ADR-0001, ADR-0004, ADR-0006, ADR-0010, ADR-0011, ADR-0012
