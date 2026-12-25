# EPI Coverage

ระบบติดตามและวิเคราะห์ความครอบคลุมการได้รับวัคซีนเด็ก สำหรับสนับสนุนการดำเนินงานระดับพื้นที่และสำนักงานสาธารณสุขอำเภอ

EPI Coverage แสดงผลข้อมูลรายบุคคลจากแหล่งข้อมูล EPI ที่นำเข้า โดยประเมินตามเกณฑ์วัคซีนที่เจ้าหน้าที่ตั้งค่าใน `vaccine_rules` ส่วนข้อมูลสถิติรวมจาก MOPH/HDC OpenData จัดเก็บใน Backend cache แยกต่างหาก (ADR-0002) และแสดงเป็นแผงอ้างอิงแบบพับ/ขยายได้บนหน้า Summary Dashboard (`/dashboard`) ผ่าน `GET /api/opendata` โดยไม่มีแท็บ OpenData บนหน้า EPI Tracking

---

## Overview

ระบบสนับสนุนงานหลัก ได้แก่:

- ติดตามการได้รับวัคซีนรายบุคคล (View 1) ตามเกณฑ์ที่ตั้งค่าใน `vaccine_rules`;
- ประเมินผล Fully Immunized (View 2) ตามเกณฑ์ View 2 ที่ตั้งค่าเป็นหลัก พร้อมแสดงค่า `result` ที่นำเข้าจาก HDC ประกอบและป้ายแจ้งผลไม่ตรงกับ HDC (ADR-0006);
- ซิงค์และจัดเก็บข้อมูลสถิติรวมจาก MOPH/HDC OpenData ใน Backend cache แยกต่างหาก และแสดงเป็นแผงอ้างอิงแบบพับ/ขยายได้บนหน้า `/dashboard` ผ่าน `GET /api/opendata` (ADR-0002, ADR-0004, `docs/features.md` §3.5);
- นำเข้าข้อมูล EPI ตามกลุ่มอายุ;
- จัดการหน่วยบริการและผู้ใช้งาน;
- จัดการเกณฑ์วัคซีนแบบ configurable;
- ตรวจสอบคุณภาพวันที่วัคซีน;
- ส่งออกข้อมูลสำหรับการติดตามในพื้นที่;
- บันทึกกิจกรรมที่สำคัญเพื่อการตรวจสอบย้อนหลัง.

---

## Reporting Views

หน้า EPI Tracking ของแต่ละกลุ่มอายุแสดงข้อมูลรายบุคคลสองมุมมอง

### View 1 — Individual Vaccine Follow-up

ใช้ข้อมูลรายบุคคลที่นำเข้าเพื่อสนับสนุนการติดตามวัคซีนตามช่วงอายุและเกณฑ์ที่ระบบกำหนด

### View 2 — Individual Fully Immunized

ใช้ข้อมูลรายบุคคลที่นำเข้า โดยตัดสินผล Fully Immunized ตามกฎ View 2 ที่เจ้าหน้าที่ตั้งค่าใน `vaccine_rules` เป็นหลัก (Accepted [ADR-0006](docs/adr/0006-vaccine-rules-sheet-is-staff-owned-primary-source.md)) และแสดงค่า `result` ที่นำเข้าจาก HDC ประกอบเคียงข้างพร้อมป้าย **“ผลไม่ตรงกับ HDC”** เมื่อคำตัดสินผ่าน/ไม่ผ่านขัดกัน เพื่อให้เจ้าหน้าที่ตรวจสอบ

ข้อมูล MOPH/HDC OpenData เป็นข้อมูลรวม (aggregate) ที่ซิงค์และจัดเก็บใน Backend cache แยกต่างหาก (ADR-0002, ADR-0004) ไม่มีแท็บ OpenData / View 3 บนหน้า EPI Tracking แต่แสดงเป็นแผงอ้างอิงแบบพับ/ขยายได้บนหน้า Summary Dashboard (`/dashboard`) ผ่าน `GET /api/opendata` (`docs/features.md` §3.5, `docs/spec.md` §3.1) โดยไม่เปลี่ยนแปลงผลประเมินรายบุคคลหรือคะแนน EPI

รายละเอียด business behavior ที่เป็น canonical source ดูที่ `docs/features.md`

---

## Architecture

สถาปัตยกรรมหลักของระบบ:

```text
Browser
  |
  v
React + TypeScript
  |
  v
Google Apps Script
  |
  +--> Google Sheets
  |
  +--> MOPH/HDC OpenData
```

องค์ประกอบหลัก:

- **Frontend:** React SPA + TypeScript + Vite
- **Backend/API:** Google Apps Script
- **Persistence:** Google Sheets
- **Authentication:** Google OAuth ผ่าน Cloudflare Worker, Session อยู่ใน cookie ([ADR-0017](docs/adr/0017-google-sign-in-and-cookie-session.md))
- **External aggregate data:** MOPH/HDC OpenData ซิงค์โดย Cloudflare Worker วันละครั้งหรือเมื่อ superadmin สั่ง (ADR-0004) และอ่านบน `/dashboard` ผ่าน `GET /api/opendata` (`docs/spec.md` §3.1)

ระบบกำลังย้ายไป Cloudflare Worker ตัวเดียวที่ใช้ D1 เป็นฐานข้อมูล ([ADR-0016](docs/adr/0016-cloudflare-workers-and-d1-platform.md)) ปัจจุบัน Worker มี `/api/health` การเข้าสู่ระบบ การลงทะเบียน Session การจัดการผู้ใช้ การจัดการสถานบริการ การอ่าน Coverage Goal การคำนวณและอ่าน Dashboard Summary การอ่าน สร้างค่าเริ่มต้น คัดลอก บันทึก และแนะนำค่าของ Vaccine Rules การอ่านรายชื่อเด็กและรายการปีงบประมาณ การอ่าน Audit Log และการซิงค์กับการอ่าน HDC OpenData แอปที่รันจาก `main` ไม่เรียก GAS แล้ว ส่วน Pages + GAS เดิมยังทำงานจนกว่าจะเลิกใช้

รายละเอียดและข้อจำกัดเชิงสถาปัตยกรรมดูที่ `docs/spec.md` และ `docs/adr/`

---

## Technology Stack

### Frontend

- React
- TypeScript
- Vite
- React Router
- Tailwind CSS
- Radix / Shadcn-style UI components
- TanStack Query
- TanStack Table
- TanStack Virtual
- Recharts
- React Hook Form
- Zod
- SheetJS
- zip.js
- jsPDF
- Vitest
- Playwright (`@playwright/test`)
- ESLint 10 and Prettier

### Backend

- Google Apps Script
- Google Sheets
- JavaScript / CommonJS-oriented tooling
- Google Apps Script type definitions

---

## Repository Structure

```text
epi-coverage/
├── src/
│   ├── client/           # React application (Feature-Sliced Design)
│   ├── worker/           # Cloudflare Worker: /api/* routes
│   └── shared/           # Code used by both Worker and client
│
├── migrations/           # Numbered D1 SQL migrations
├── e2e/                  # Offline Playwright E2E specs (local Worker and D1, GAS mocked)
├── cloudflare.config.ts  # Worker configuration: local, staging and prod modes
│
├── backend/
│   ├── src/              # Google Apps Script backend
│   └── tests/            # Offline node --test unit & contract suites
│
├── scripts/              # Verification orchestrator, GAS deploy guards, provisioning & data migration wizards
│
├── docs/
│   ├── agent-workflow.md # Layer 3 read-on-demand execution & UI workflow playbook
│   ├── agents/           # Issue tracker, triage label & domain doc metadata
│   ├── deployment.md     # Staging & production deployment, provisioning & data migration wizards
│   ├── features.md
│   ├── schema.md
│   ├── spec.md
│   └── adr/              # ADR-0001 – ADR-0020
│
├── AGENTS.md             # Layer 2 canonical project agent rules (SSOT)
├── CLAUDE.md             # Single-line Claude adapter (@AGENTS.md)
├── CONTEXT.md            # Domain vocabulary SSOT
├── DESIGN.md             # UI & design system SSOT
├── task.md               # Historical Phase 1 archive (non-canonical)
└── README.md
```

The client follows Feature-Sliced Design principles. Existing boundaries should be preserved unless a deliberate architectural change is made.

---

## Prerequisites

Local development and verification require:

- Git
- Node.js 26 Active LTS (`.nvmrc`, `engines.node`: `>=26.0.0 <27.0.0`)
- pnpm 12 (`engines.pnpm`: `>=12.0.0 <13.0.0`)
- Bash and `jq` (the wizards and their tests)

Do not commit credentials, tokens, private health data, or production `.env` files.

---

## Local Development

Clone the repository and enter the project directory:

```bash
git clone https://github.com/9GotStory/epi-coverage.git
cd epi-coverage
```

Install dependencies (online setup step, strictly separated from offline verification):

```bash
pnpm install
```

Install the Playwright Chromium browser binary for E2E tests (online setup step, required once per machine/Playwright version):

```bash
pnpm setup:browsers
```

To sign in locally, put the Worker's secrets in an untracked `.dev.vars` file at the repository root. Sign-in is refused without the first two:

```text
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
FIRST_SUPERADMIN_EMAIL=...
HDC_ZIP_PASSWORD=...
```

Use a Google OAuth client made for development, and allow the redirect address `http://localhost:5173/api/auth/google/callback` in it. In an empty local database, `FIRST_SUPERADMIN_EMAIL` becomes the first `superadmin`. `HDC_ZIP_PASSWORD` opens the encrypted ZIPs you import; use one you make up, with synthetic ZIPs.

Create the local D1 database, then start the development server, which runs the Worker and the app together:

```bash
pnpm db:migrate:local
pnpm dev
```

To check a screen as any Role without a Google account, run `pnpm session --role admin` and put the cookie it shows in your browser ([docs/deployment.md](docs/deployment.md#sign-in-without-a-google-account)). In an empty database this takes the place of `FIRST_SUPERADMIN_EMAIL`.

A new database has no Facilities, so nobody can register into it. Sign in as the first `superadmin` before anyone registers, then add a synthetic Facility under **สถานบริการ** on `/admin`.

To fill the 1-, 2-, 3- and 5-year pages, run `pnpm seed`. It writes synthetic children and their two Facilities ([docs/deployment.md](docs/deployment.md#synthetic-records)).

`/api/health` reports the environment, the deployed commit and whether D1 answers. Build and preview the production output locally with:

```bash
pnpm build
pnpm preview
```

---

## Backend

The backend is implemented with Google Apps Script.

Backend source is maintained under:

```text
backend/
```

The GAS application owns backend responsibilities such as:

- persistence;
- authenticated application operations;
- imports and synchronization;
- administrative behavior;
- vaccine-rule configuration;
- audit-related behavior;
- server-side external API integration.

Do not move privileged backend behavior into the browser without an explicit architectural decision.

---

## Environment and Secrets

Runtime configuration and credentials must not be hardcoded into source code.

Follow the current architecture and `.gitignore` rules for environment-specific values.

Never commit:

- OAuth secrets;
- deployment credentials;
- private tokens;
- production health records;
- real CID data;
- ignored local EPI source datasets.

Local files matching `EPI-*YEAR.json` are treated as local source data and must remain untracked unless a separately designed sanitized-data workflow explicitly permits otherwise.

---

## Data Integrity

Healthcare facility identifiers must be preserved as strings.

Values containing leading zeroes must not be converted to numbers.

For example:

```text
06422
```

must not be normalized to:

```text
6422
```

See `docs/schema.md` for the canonical data contract.

---

## Testing and Verification

The repository uses a unified, **100% offline Verification Gate** at the root (`pnpm verify`) on Node.js 26 Active LTS (`.nvmrc`) and pnpm 12, strictly separated from online setup commands (`pnpm install` and `pnpm setup:browsers`).

### Unified Offline Verification Gate

Run all nine checks in fail-closed order from the repository root:

```bash
pnpm verify
```

`pnpm verify` executes:

1. Node.js 26 / pnpm 12 toolchain check (`.nvmrc` and `package.json` `engines`)
2. TypeScript typecheck of client, Worker and tooling (`pnpm typecheck`)
3. ESLint 10 over client, Worker, shared code, scripts and E2E (`pnpm lint`; `backend/` and `.impeccable/` are ignored), then a Prettier check of the whole repository (`pnpm format:check`; `pnpm format` rewrites the files)
4. Worker HTTP tests against a real local D1 with every migration applied (`pnpm test:worker`)
5. Vitest suite for the client, shared code, configuration, wizards and developer commands (`pnpm test:client`)
6. Production build of Worker and client (`pnpm build`)
7. GAS unit & contract tests (`pnpm test:gas`)
8. GAS deployment guard tests, mock-only and non-circular (`pnpm test:deploy-guards`)
9. Playwright E2E under fail-closed loopback-only network isolation (`pnpm test:e2e`)

To test the verification orchestrator itself:

```bash
pnpm test:verify
```

### Fast Inner-Loop Suites

#### Client and Worker

```bash
pnpm typecheck
pnpm check:style
pnpm test
pnpm build
```

For interactive development, Vitest watch mode is available (`pnpm test:watch`); `test:watch` is a developer convenience and is not a completion gate.

#### Backend

```bash
pnpm test:gas
```

Backend tests use Node's built-in test runner (`node --test`).

#### End-to-End (browser, local Worker and D1, loopback-only isolation)

E2E tests run on the production build served by the local Worker, with the real Content Security Policy and a local D1 of their own that is created anew for every run (Issue #239). A test signs in by seeding a synthetic Session in that database, so no Google account is needed and the app has no entry point made for tests. Calls to the GAS backend are answered with synthetic fixtures, and both a non-loopback network request and a policy violation fail the test. Run them with:

```bash
pnpm test:e2e
```

The first run requires `pnpm setup:browsers` (Playwright Chromium binary). Spec files live in `e2e/` and use the `.e2e.ts` suffix so Vitest does not pick them up.

### Lean CI

**Local Offline Verification (`pnpm verify`) is the primary Quality Gate.** GitHub Actions CI (`.github/workflows/ci.yml`) is a secondary lean safeguard (single job pinned to `.nvmrc` Node 26, PR concurrency cancellation, pnpm and Playwright Chromium caching, and conservative `paths-ignore` for docs and `.gitleaksignore`). If GitHub Actions minutes quota is exhausted or CI does not run, report the exact status truthfully and request separate PO Acceptance — never claim CI passed.

### Verification Rule

Typechecking, linting, unit testing, building, deploy-guard testing, and E2E testing are separate checks.

A successful build does not imply that tests passed, and a successful test run does not imply that linting, typechecking, or E2E passed.

Do not claim a check passed unless that specific command was actually executed successfully.

---

## Documentation

EPI Coverage uses explicit documentation ownership to reduce duplicated or conflicting rules.

| Question                                 | Canonical Source                               |
| ---------------------------------------- | ---------------------------------------------- |
| What does a domain term mean?            | `CONTEXT.md`                                   |
| What should the system do?               | `docs/features.md`                             |
| What does the data mean?                 | `docs/schema.md`                               |
| How is the system architected?           | `docs/spec.md`                                 |
| Why was an architecture chosen?          | `docs/adr/`                                    |
| How is the Worker deployed?              | `docs/deployment.md`                           |
| How should the UI look?                  | `DESIGN.md`                                    |
| How must coding agents work?             | `AGENTS.md` (`CLAUDE.md` imports `@AGENTS.md`) |
| What is the agent workflow & UI overlay? | `docs/agent-workflow.md`                       |

Do not duplicate canonical rules into several documents.

---

## Architecture Decision Records

Significant architectural decisions are recorded under:

```text
docs/adr/
```

Complete ADR Index (`ADR-0001`–`ADR-0020`):

- [ADR-0001](docs/adr/0001-use-google-apps-script-and-google-sheets.md) — Use Google Apps Script and Google Sheets for the application backend (**Superseded** by ADR-0016)
- [ADR-0002](docs/adr/0002-separate-individual-and-aggregate-epi-data.md) — Separate individual EPI data from aggregate HDC OpenData (**Accepted**)
- [ADR-0003](docs/adr/0003-centralize-config-driven-vaccine-rules.md) — Centralize configurable vaccine-rule ownership in the backend (**Accepted**)
- [ADR-0004](docs/adr/0004-rate-limit-safe-moph-opendata-sync.md) — Use paced, bounded retries for MOPH OpenData synchronization (**Accepted**)
- [ADR-0005](docs/adr/0005-route-opendata-through-external-relay.md) — Route OpenData acquisition through an external fetch relay (**Deprecated** — Workers runtime rejected at Issue #39 canary; acquisition is direct from the backend to MOPH under ADR-0004)
- [ADR-0006](docs/adr/0006-vaccine-rules-sheet-is-staff-owned-primary-source.md) — The staff-configured `vaccine_rules` sheet is the primary source for follow-up; rule evaluation is authoritative for View 2 (**Accepted**)
- [ADR-0007](docs/adr/0007-mandatory-import-preflight.md) — Every EPI import runs a read-only, server-enforced preflight; risky imports need typed confirmation (**Accepted**)
- [ADR-0008](docs/adr/0008-vaccine-rule-birth-window-keyed-on-birth-date.md) — A schedule change between cohorts is a per-rule Birth Window keyed on birth date (**Accepted**)
- [ADR-0009](docs/adr/0009-import-undo-is-exact-or-refused.md) — Import Undo reverses only record activity, exact or refused (**Accepted**)
- [ADR-0010](docs/adr/0010-import-undo-finishes-or-stays-unfinished.md) — Import Undo records an `undoing` plan first, becomes `undone` only when every step completes, and blocks Imports while unfinished (**Superseded** by ADR-0020)
- [ADR-0011](docs/adr/0011-last-chunk-finalizes-the-import.md) — Writing the last missing chunk finalizes the Batch in the same request (**Superseded** by ADR-0020)
- [ADR-0012](docs/adr/0012-finalize-audit-is-rebuilt-from-the-receipt.md) — Exactly one `cleanup_epi_data` audit event per finalized Batch, rebuilt from the `finalize` receipt marker (**Superseded** by ADR-0020)
- [ADR-0013](docs/adr/0013-superadmin-alone-manages-roles.md) — Only `superadmin` changes a Role; `admin` changes only `user` rows; no one changes their own row (**Accepted**)
- [ADR-0014](docs/adr/0014-facility-breakdown-is-not-public.md) — Facility Breakdown on `/dashboard` is returned only to authenticated callers; summary actions stay public and return 401 to rejected tokens (**Accepted**)
- [ADR-0015](docs/adr/0015-global-first-multi-agent-and-frontend-design-baseline.md) — Adopt 3-layer Global-First multi-agent governance (`AGENTS.md`, single-line `CLAUDE.md`, read-on-demand `docs/agent-workflow.md`), retire bundled repository skills, align GitHub Issues as sole SSOT, and configure `.impeccable/` ignore hygiene (**Accepted**)
- [ADR-0016](docs/adr/0016-cloudflare-workers-and-d1-platform.md) — Run the app and its API on one Cloudflare Worker with D1 as the only store (**Accepted**)
- [ADR-0017](docs/adr/0017-google-sign-in-and-cookie-session.md) — Sign-in is Authorization Code with PKCE handled by the Worker; the Session is an `HttpOnly` cookie stored only as a hash; state-changing requests must come from the app's own origin. (**Accepted**)
- [ADR-0018](docs/adr/0018-rest-api.md) — REST resources with real HTTP status codes replace the POST-only rule; `401` means only Session End, and a Lost Response is the absence of an answer. (**Accepted**)
- [ADR-0019](docs/adr/0019-epi-records-in-one-table-with-a-json-column.md) — One table for the Individual EPI Records of every Age Group, with the Record Identity in columns and every other source field in one JSON object, because D1 allows 100 columns per table. (**Accepted**)
- [ADR-0020](docs/adr/0020-import-and-import-undo-are-one-transaction.md) — An Import, and an Import Undo, is one request and one D1 transaction (**Accepted**)

See `docs/adr/README.md` for ADR policy, lifecycle, and full summaries.

---

## AI-Assisted Development

The repository follows a **3-Layer Global-First Multi-Agent Governance** model ([ADR-0015](docs/adr/0015-global-first-multi-agent-and-frontend-design-baseline.md)) across **Claude Code**, **Codex CLI**, and **Antigravity**:

- **Layer 1 (Host Global — Untouched):** Host-level Global Rules, Global Skills, Global Design Hooks, and user-local settings live outside repository control. The repository bundles zero local skills (no `.agents/skills/`, `.claude/skills/`, or `skills-lock.json`).
- **Layer 2 (Project Rules SSOT):** Root `AGENTS.md` is the canonical project-wide agent operating contract; `CLAUDE.md` is strictly a single-line adapter (`@AGENTS.md`).
- **Layer 3 (Read-on-Demand Playbook):** `docs/agent-workflow.md` defines task-proportional workflows, the Impact-Driven Impeccable 3-Tier UI Overlay (with mandatory PO Design Approval before Tier 2/Tier 3 implementation), GAS browser verification boundaries, Governance vs Production Release separation, One Issue per Session (`/clear`), and Two-Layer Acceptance Verification.
- **Issue Tracker SSOT:** GitHub Issues (`9GotStory/epi-coverage`) via the `gh` CLI is the sole SSOT for specs, tickets, and tracking (`docs/agents/issue-tracker.md`, no `.scratch/` fallback).

Agents must also follow the canonical domain, architecture, data, design, and ADR documentation applicable to each change. Skills do not override the repository's canonical rules.

---

## Security and Privacy

EPI Coverage processes health-related information and must be developed with appropriate security and privacy discipline.

Development rules include:

- do not commit production health records;
- do not include real CID values in test fixtures;
- do not expose sensitive records through logs;
- do not hardcode credentials or secrets;
- preserve authentication and authorization boundaries;
- use synthetic or irreversibly anonymized data for automated tests;
- do not bypass `.gitignore` to commit sensitive local datasets.

Correctness, data integrity, security, and traceability take priority over implementation speed.

---

## Legacy Planning

`task.md` is retained at the repository root as a **historical Phase 1 archive** (marked with an Archive Banner) and is not a canonical tracker.

All active specs, tickets, decisions, and tracking live in GitHub Issues (`9GotStory/epi-coverage`, see `docs/agents/issue-tracker.md`).

---

## Development Principle

EPI Coverage follows a simple project principle:

**Simple — Structured — Sustainable**

Prefer the smallest coherent solution that:

- preserves documented business behavior;
- protects sensitive data;
- respects existing architectural boundaries;
- is testable;
- is maintainable;
- avoids unnecessary abstraction or infrastructure.
