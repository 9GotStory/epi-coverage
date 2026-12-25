# EPI Coverage — Project Agent Rules (Layer 2 SSOT)

This file is the canonical Layer 2 operating contract for AI coding agents working in EPI Coverage across **Claude Code**, **Codex CLI**, and **Antigravity**.

EPI Coverage is a district-level childhood immunization coverage and follow-up system containing public-health business rules and potentially sensitive health-related data. Correctness, data integrity, security, privacy, and traceability take priority over implementation speed.

---

## 1. 3-Layer Governance & Single-Source Contract

- **Layer 1 (Host Global — Untouched):** Host-level Global Rules, Global Skills, Global Design Hooks, and user-local settings (for example `.claude/settings.local.json`) live outside repository control. Never modify Host Global Configurations, Global Skills, Global Design Hooks, or user-local settings during repository work.
- **Layer 2 (Project Rules SSOT):** Root `AGENTS.md` (this file) is the single source of truth for EPI Coverage project rules across all supported agents.
- **Single-Line Claude Adapter (`CLAUDE.md`):** Root `CLAUDE.md` must remain strictly a single-line cross-platform import (`@AGENTS.md`).
- **Explicit `setup-matt-pocock-skills` Override Rule:** Whenever `setup-matt-pocock-skills` or any agent-instruction update runs, it **must edit only `AGENTS.md` and must never edit or overwrite `CLAUDE.md`**.
- **Layer 3 (Read-on-Demand Playbook):** Task-proportional workflows, frontend design tiers, release boundaries, and acceptance verification live in [docs/agent-workflow.md](docs/agent-workflow.md). Read it on demand rather than duplicating it here.
- **Zero-Bundled Skills & Artifact Hygiene:** Rely on host-level Global Skills; keep the repository free of bundled repository skills (`.agents/skills/`), `.claude/skills/` symlinks, `skills-lock.json`, project-level hooks, and duplicate `PRODUCT.md`. Keep `.impeccable/` ignored in Git, ESLint and Prettier and never commit `.impeccable/` runtime artifacts without explicit project approval.

---

## 2. Canonical Source of Truth

Do not duplicate canonical information between documents. When sources appear to conflict, stop and identify the conflict rather than silently choosing one.

| Topic                                 | Canonical Document       | Notes                                                                                                         |
| ------------------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Project agent rules & hard guardrails | `AGENTS.md`              | Layer 2 SSOT (`CLAUDE.md` imports `@AGENTS.md`)                                                               |
| Execution workflow & UI overlay       | `docs/agent-workflow.md` | Layer 3 read-on-demand playbook                                                                               |
| Domain vocabulary                     | `CONTEXT.md`             | Sole Domain Vocabulary SSOT — **do not rename to `GLOSSARY.md`** and **do not create `PRODUCT.md`**           |
| Business behavior & vaccine rules     | `docs/features.md`       | Vaccine evaluation, age groups, coverage views, business rules, field mappings                                |
| Data contract & Google Sheets schema  | `docs/schema.md`         | Sheets structure, column names, field types, identifiers, storage constraints                                 |
| Technical architecture & security     | `docs/spec.md`           | Frontend/backend architecture, integration boundaries, auth, deployment constraints                           |
| Worker deployment & provisioning      | `docs/deployment.md`     | Staging and production workflows, both wizards, where secrets live, deployed commit                           |
| UI & design system                    | `DESIGN.md`              | Incumbent design tokens, typography, layout, component appearance — honor verbatim unless PO approves updates |
| Architectural decisions               | `docs/adr/`              | `ADR-0001`–`ADR-0020` (see `docs/adr/README.md`); never silently override an Accepted ADR                     |

### Required Reading Before Editing

At minimum, inspect:

1. this `AGENTS.md`;
2. the relevant existing implementation;
3. the tests around the affected behavior;
4. the applicable canonical documents (`DESIGN.md` for UI, `docs/features.md` for vaccine/business rules, `docs/schema.md` for data/schema, `docs/spec.md` for architecture/security, `CONTEXT.md` for domain terminology, relevant `docs/adr/*` for architectural constraints).

Do not mechanically read unrelated documents merely to satisfy a checklist.

---

## 3. Quick Routing

For task-proportional workflows across the 6 task types, Impact-Driven Impeccable 3-Tier UI Overlay (`None` / `Tier 1` / `Tier 2` / `Tier 3` with mandatory PO Design Approval before Tier 2/Tier 3 implementation), Advisory-only Global Design Hooks policy, Graceful Degradation when skills are unavailable, GAS browser verification boundaries, Governance vs Production Release separation, One Issue per Session (`/clear`), Two-Layer Acceptance Verification, or optional host Global Skills bootstrap, read [docs/agent-workflow.md](docs/agent-workflow.md) on demand.

---

## 4. Repository Architecture & Boundaries

```text
src/client/   React + TypeScript + Vite (Feature-Sliced Design)
src/worker/   Cloudflare Worker: the /api/* routes (Hono)
src/shared/   Code used by both Worker and client: response schemas, the vaccine rule engine
migrations/   Numbered D1 SQL migrations
e2e/          Playwright E2E specs
backend/      Plain JS Google Apps Script + Google Sheets, until each behaviour is ported
docs/         Canonical business, schema, spec, ADR, workflow, and agent metadata docs
```

The system is moving from GAS + Sheets to one Cloudflare Worker with D1 (`ADR-0016`). Today the Worker serves the app, `/api/health`, sign-in, registration, the Session, user administration, Facility management, reading Coverage Goals, computing and reading Dashboard Summaries, reading, seeding, cloning and saving Vaccine Rules, suggesting their settings, Import, Import Undo, reading Individual EPI Records and the list of Fiscal Years, reading the Audit Log, and the OpenData sync, daily or started by a `superadmin`, and reading what it fetched. In production it also backs up the database to R2 every week. `pnpm seed` writes synthetic records. The app no longer calls GAS; `backend/` still serves the old Pages deployment until that is decommissioned.

- **Client (Feature-Sliced Design):** `src/client/` is organized into `app/`, `features/`, `pages/`, `shared/`, and `widgets/`. Respect existing FSD layer boundaries; do not move code between layers or introduce speculative abstractions without a concrete requirement. Keep `src/client/` free of GAS and `src/worker/` imports.
- **Dev server file access:** The Vite root is the repository root, where untracked health datasets sit. Keep `server.fs.allow` in `vite.config.ts` limited to the app's own folders.
- **Shared (`@shared/…` → `src/shared/`):** Keep it free of React, DOM, Hono and Worker imports. It is not the client's own `@/shared/…` layer.
- **Worker + D1 (`ADR-0016`):** Bind every value in SQL. Change the schema only with a new numbered file in `migrations/`; never edit a migration that has been applied to a deployed database.
- **`cloudflare.config.ts`:** Modes `staging` and `prod` read their D1 database id from `STAGING_D1_DATABASE_ID` / `PROD_D1_DATABASE_ID`; Vite's and Vitest's default modes are local, and any other mode is refused. Never commit an account id or database id. `cf` commands act on the remote account unless `--local` is passed.
- **Backend (GAS + Sheets, until ported):** Preserve plain JS GAS constraints, batch Sheets I/O (`getValues()` / `setValues()`, never `setValue()` inside loops), and the existing `backend/deploy.sh` + untracked `DEPLOYMENT_ID` (`backend/deploy.config.sh`) deployment contract.
- **Generated & Protected Paths:** Never manually edit `node_modules/`, `dist/` or `.cloudflare/`. Keep local untracked datasets (`EPI-*YEAR.json`) untouched.

---

## 5. Non-Negotiable EPI Hard Guardrails

### 5.1 PDPA & Sensitive Data Rules

Treat individual-level health and identity data as sensitive. Never:

- commit production health records, credentials, tokens, or `.env*` files;
- include real personal data in test fixtures, logs, documentation, or screenshots;
- bypass `.gitignore` using `git add -f` for ignored production-data files;
- delete or commit local untracked `EPI-*YEAR.json` datasets;
- give the backup bucket public access, serve a backup through the app, or copy one into the repository, staging or a local database ([docs/deployment.md](docs/deployment.md#backups)).

Use synthetic or irreversibly anonymized fixtures exclusively in automated tests. If any real personal data or real secret is discovered in tracked files or Git history, **halt immediately and report to the Product Owner as a separate Security Incident** without disclosing raw sensitive values.

### 5.2 Identifier Integrity (`hoscode` & Leading Zeroes)

Healthcare facility codes (`hoscode`, `bcg_hospcode`, and similar identifiers) may contain leading zeroes. They are identifiers, not quantities:

- preserve them as strings at every layer;
- never intentionally coerce them to numbers or strip leading zeroes;
- convert to string as soon as an imported file is read (`src/shared/import/`);
- apply `range.setNumberFormat("@")` before `setValues()` when writing them to Google Sheets (`docs/schema.md`, `docs/spec.md` §3.2).

Do not change field meaning, identifiers, mappings, or vaccine-field semantics without confirming `docs/schema.md`, `docs/features.md`, and tests.

### 5.3 Vaccine Rules Engine, Birth Window, HDC Semantics & Data Separation

Do not infer public-health business rules from general medical knowledge when repository-defined rules exist:

- **Individual vs Aggregate Separation (`ADR-0002`):** Keep Individual EPI Records strictly separate from aggregate MOPH/HDC OpenData.
- **Vaccine Rules Authority (`ADR-0003`, `ADR-0006`):** The staff-configured `vaccine_rules` (a D1 table; a sheet on the old GAS platform) are owned by the backend and are the authoritative primary source for follow-up and View 2 Fully Immunized evaluation. Imported HDC `result` values are displayed alongside for comparison and never override configured View 2 rules.
- **Birth Window (`ADR-0008`):** Schedule changes between cohorts are modeled as a per-rule Birth Window keyed on birth date.
- **MOPH/HDC OpenData Sync Boundary (`ADR-0004`, `ADR-0005` Deprecated):** The Worker is the client that synchronizes MOPH/HDC OpenData: a Cron Trigger once a day, and `POST /api/opendata/sync` when a `superadmin` asks, never two at once and by hand at most once in 5 minutes; one request at a time with pacing, bounded transient retries (429/5xx) and an honest User-Agent. A dataset that could not be fetched keeps its previous rows. The browser reads aggregate OpenData only through `GET /api/opendata/…`, which answers from D1. **The Worker is never a pass-through: that `superadmin` request only starts the same sync and is never answered with what MOPH sent, no other request to this system may cause a request to MOPH, and the retired Relay (`Issue #39` / `ADR-0005`) stays retired.**

### 5.4 Import Preflight, Undo & Audit Integrity

- **Mandatory Import Preflight (`ADR-0007`):** Every EPI import runs a read-only, server-enforced preflight; risky imports require typed confirmation. The confirmation sends the file again with the fingerprint of its Preflight, and the Worker repeats the whole check. Only the Worker opens an encrypted ZIP; its password (`HDC_ZIP_PASSWORD`) never reaches D1, a log, an answer or the browser.
- **One Transaction (`ADR-0020`):** The Batch, every record change, the Dashboard Summaries and exactly one `cleanup_epi_data` audit event commit in one D1 `batch()`, or nothing does. Only the Worker computes a Dashboard Summary; never accept its numbers from a client. Never add a step between writing and finishing a Batch, or a status for an unfinished one. A confirmation carries a client-generated command reference; the same reference never writes twice.
- **Exact-or-Refused Import Undo (`ADR-0009`, `ADR-0020`):** Import Undo reverses only record activity, exact or refused (batches that updated existing records cannot be undone), in one transaction. The same condition decides in the preview and inside the transaction; never add a state for an undo that is not finished.

### 5.5 Authentication, RBAC, Public `/dashboard`, POST-Only API & Fail-Closed `doGet` 405

Security-sensitive behavior must fail closed:

- Never hardcode secrets, OAuth credentials, deployment IDs, or private endpoint configuration; never remove authentication/authorization checks; never trust client-provided authorization state; never expose privileged functionality through UI-only checks.
- **Role Management (`ADR-0013`):** Only `superadmin` changes a Role; `admin` changes only rows whose Role is `user`; no user changes their own row.
- **Public `/dashboard` & Facility Breakdown Authorization (`ADR-0014`):** The Summary Dashboard (`/dashboard`) stays public for district totals, district per-vaccine counts, and Coverage Goals. Facility Breakdown (`facilityBreakdownV1` / `facilityBreakdownV2`) is returned only to a signed-in caller (an approved account, any Role). `GET /api/dashboard-summaries` answers a visitor with only the fields of `districtSummarySchema`, so a field about a single Facility never goes there, and returns `401` (Session End) for a rejected Session; the browser clears its query cache whenever signed-in state changes (sign-in, Sign-out, Session End).
- **REST API (`ADR-0018`):** `GET` never changes data, except that a refused Session is deleted. `401` means Session End and nothing else; missing permission is `403`. No answer from the Worker is a Lost Response (`CONTEXT.md` §50), never a Session End. Error bodies and logs never contain individual-level data, Session ids, tokens or secrets.
- **Request Protections (`ADR-0017`, `docs/spec.md` §3.1):** Every state-changing request must carry the app's own `Origin`. Keep the Content Security Policy in `public/_headers` free of inline scripts, third-party scripts and `eval`. The Audit Log takes the IP address and User-Agent from the request, never from its body.
- **GAS Backend Until Removed (`Issue #156`):** Every GAS action executes through `doPost`; `doGet` always returns static status `405` (fail closed). No GAS answer ends the Worker's Session.
- **Sign-in & Session (`ADR-0017`, `docs/schema.md` §8):** The Worker runs Google sign-in; the browser never receives a Google token, and neither a token nor a digest of one is stored. The Session id exists only in a `__Host-`, `HttpOnly` cookie; D1 stores its SHA-256. Role, Approval Status and Facility Code are read from D1 on every request. Tests sign in by seeding a Session in the local D1; never add a test-only entry point to production code.

### 5.6 Governance vs Production Release Separation

- Never deploy the GAS backend for Governance-only, documentation, or CI-only changes, and never run live `clasp push`/`deploy` without explicit PO authorization.
- Never start or approve the **Deploy Production** workflow, run `scripts/provision.sh` or `scripts/migrate-sheets.sh`, or change a GitHub Environment or `ENABLE_CLOUDFLARE_DEPLOY` without explicit PO authorization ([docs/deployment.md](docs/deployment.md)).
- Inspect Cloudflare Pages configuration read-only and obtain explicit PO approval before changing any Cloudflare Pages configuration or pushing/merging changes that could trigger Cloudflare Pages production deployment.

---

## 6. Verification & CI Quota Honesty

Do not claim a change is complete without running the relevant automated checks.

### Active Offline Verification Gate

Run the unified verification gate on **Node.js 26 Active LTS** (`.nvmrc`) and **pnpm 12** before claiming any change complete:

```bash
pnpm verify
```

`pnpm verify` executes **100% offline** (strictly separated from online setup commands `pnpm install` and `pnpm setup:browsers`) across all nine checks in fail-closed order:

1. Node.js 26 / pnpm 12 toolchain check (`.nvmrc` and `package.json` `engines`)
2. TypeScript typecheck of client, Worker and tooling (`pnpm typecheck`)
3. ESLint 10 over client, Worker, shared code, scripts and E2E (`pnpm lint`; `backend/` and `.impeccable/` are ignored), then a Prettier check of the whole repository (`pnpm format:check`; `pnpm format` rewrites the files)
4. Worker HTTP tests against a real local D1 with every migration applied (`pnpm test:worker`)
5. Vitest suite for the client, shared code, configuration, wizards and developer commands (`pnpm test:client`)
6. Production build of Worker and client (`pnpm build`)
7. GAS unit & contract tests (`pnpm test:gas`)
8. GAS deployment guard tests, mock-only and non-circular (`pnpm test:deploy-guards`)
9. Playwright E2E under fail-closed loopback-only network isolation (`pnpm test:e2e`)

For fast inner-loop checks while developing (or testing the orchestrator itself via `pnpm test:verify`):

```bash
pnpm typecheck && pnpm check:style && pnpm test && pnpm build && pnpm test:e2e
pnpm test:gas
```

- `pnpm test:watch` is for interactive development only and is not a completion gate.
- Run the full offline `pnpm verify` gate whenever a change can affect shared behavior, data handling, wiring, verification/CI scripts, or production builds.
- Testing, linting, typechecking, building, and E2E are independent verification signals—never report one as evidence that another passed, and never treat manual inspection as equivalent to an available automated check.
- If an expected verification command is missing, broken, skipped, or cannot be executed, report that explicitly rather than claiming verification succeeded.

### CI Quota Honesty

- **Local Offline Verification is the primary Quality Gate; GitHub Actions CI (`.github/workflows/ci.yml`) is a secondary safeguard.** Both rules here hold whether the repository is public or private.
- If GitHub Actions minutes quota is exhausted or CI does not run, report the exact status truthfully and request separate PO Acceptance—**never claim CI passed**.

---

## 7. Engineering Discipline

- **External Docs & Research:** Do not rely on remembered library behavior when correctness depends on a specific installed version; inspect the repository's actual version and consult primary documentation before changing library-dependent behavior.
- **Change Discipline:** Make the smallest coherent change that satisfies the requirement; preserve unrelated behavior; avoid opportunistic refactoring or unrelated file edits; never weaken validation or test assertions to make tests pass; surface conflicts with documented invariants immediately.
- **Testing Principles:** Verify externally observable behavior through stable public seams rather than internals. Prefer regression tests for confirmed bugs, known-good expected values from canonical business rules, and synthetic fixtures only.
- **Documentation Discipline:** Update canonical documents only when source-of-truth facts change; link instead of duplicating.
- **Git Discipline:** Run `git status --short --branch` before editing; keep commits focused; never overwrite unrelated local changes; never force-push, rewrite shared history, delete branches, run destructive resets, commit ignored production data, or mix unrelated cleanup into a scoped change without explicit authorization. Keep ad-hoc scripts outside committed source.
- **Working With Uncertainty:** Never silently guess on vaccine evaluation, public-health calculations, data mappings, facility identifiers, authentication/authorization, privacy, destructive operations, or external API contracts. Investigate canonical docs first and surface contradictions before changing behavior.
- **Engineering Priorities:** When trade-offs arise, prefer in order: (1) Correctness, (2) Data integrity, (3) Security and privacy, (4) Simplicity, (5) Maintainability, (6) Testability, (7) Performance based on demonstrated need.

---

## 8. Agent Skills & Metadata

### Workflow

Proportional execution workflows, the 3-Tier Impeccable UI Overlay, and acceptance gates live in [docs/agent-workflow.md](docs/agent-workflow.md) (read on demand).

### Issue Tracker

GitHub Issues (`9GotStory/epi-coverage`) via the `gh` CLI is the **sole SSOT** (no `.scratch/` local fallback), with mandatory Target Repository verification, explicit `--repo 9GotStory/epi-coverage` targeting, and GitHub Native Blocking Dependencies. See [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md).

### Triage Labels

Five canonical Matt Pocock triage roles (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`), with no automatic remote label creation during bootstrap. See [docs/agents/triage-labels.md](docs/agents/triage-labels.md).

### Domain Docs

Single-context layout using root `CONTEXT.md` (sole Domain Vocabulary SSOT—never renamed to `GLOSSARY.md`) and `docs/adr/`. See [docs/agents/domain.md](docs/agents/domain.md).
