# Execution Workflow & Frontend Design Overlay (Layer 3 Playbook)

Read-on-demand playbook for executing engineering and UI tasks proportionally in EPI Coverage across **Claude Code**, **Codex CLI**, and **Antigravity**. Skills listed here are **supportive tools, not rigid mandatory ceremony**—scale workflow depth to actual scope, complexity, and risk while upholding every hard guardrail in [AGENTS.md](../AGENTS.md).

> **Zero-Agent Runtime Invariant:** Developing, testing, linting, building, and passing EPI Coverage's Verification Gates require **zero** AI agents, **zero** Global Skills, and **zero** external network access.

---

## 1. Matt Pocock Proportional Workflow Matrix (6 Task Types)

Select the lightest workflow justified by impact, complexity, and risk. Core steps rely strictly on skills active across Claude Code, Codex CLI, and Antigravity.

| Task Type       | Scope / Risk Tier                    | Recommended Flow (Core Cross-Agent Skills)                                                                       | Explicit Shortcuts Permitted                                                                 |
| --------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| **New Project** | Greenfield module / major initiative | `grill-with-docs` → `domain-modeling` → `to-spec` → `to-tickets` → `tdd` + `implement` → `code-review` → Gate    | Skip `domain-modeling` only when no new domain terms or ADRs emerge                          |
| **New Feature** | Large / high-risk                    | `grill-with-docs` → `to-spec` → `to-tickets` → `tdd` + `implement` → `code-review` → Gate                        | Combine spec & tickets for moderate single-PR features                                       |
| **New Feature** | Small / low-risk                     | Focused `tdd` + implementation → optional `code-review` → Gate                                                   | **Explicitly skip grilling, formal spec, and ticket slicing**                                |
| **UI Redesign** | Single or multi-surface              | `grill-with-docs` → optional `to-spec`/`to-tickets` → **PO Design Approval** → UI Tier → `code-review` → Gate    | Skip `to-spec`/`to-tickets` for single-surface redesigns; **never skip PO Design Approval**  |
| **Bug Fix**     | Localized or systemic                | `diagnosing-bugs` (repro, falsifiable hypotheses, root cause) → regression test (`tdd`) → minimal fix → Gate     | Skip `code-review` for small isolated fixes; run `code-review` for broad or high-risk fixes  |
| **Refactoring** | Architectural / wide                 | `codebase-design` → optional expand-and-contract `to-tickets` → behavior-preserving tests → `code-review` → Gate | Use `codebase-design` when reshaping module seams or deepening interfaces                    |
| **Refactoring** | Minor / localized                    | Behavior-preserving cleanup with existing tests green → Gate                                                     | **Explicitly skip `codebase-design`** for minor structural cleanups                          |
| **Maintenance** | Routine chores / docs / governance   | Direct scoped execution → Gate                                                                                   | Skip grilling, specs, tickets, and UI tools unless introducing breaking/architectural change |

- **Gate** refers to EPI Coverage's active offline **Verification Gate**: `pnpm verify` on Node.js 26 Active LTS and pnpm 12 (`.nvmrc`, strictly separated from `pnpm install` / `pnpm setup:browsers`).
- **User-invoked vs. model-invocable skills:** Stage skills such as `/grill-with-docs`, `/to-spec`, `/to-tickets`, `/implement`, and `/setup-matt-pocock-skills` are user-invoked. When work reaches one of those stages, stop and give the user the exact command (for example `/implement #204`) and wait for them to invoke it. Model-invocable core skills (`tdd`, `code-review`, `domain-modeling`, `research`, `diagnosing-bugs`, `codebase-design`) run inside their stage or directly for proportional scoped tasks.

---

## 2. Impact-Driven Impeccable 3-Tier UI Overlay

Frontend design rigor is **decoupled from task type**. Select **None / Tier 1 / Tier 2 / Tier 3** strictly by **UI impact, complexity, and risk**—never by task label alone (for example, a backend/GAS-only **New Feature** uses **None**, while a visual **Bug Fix** may use **Tier 1**).

| UI Tier    | When to Select                                                                                            | Required Frontend Tools & Sequence                                                                                                                                                                                                                                  |
| ---------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **None**   | Backend, GAS, Sheets logic, vaccine rules engine, schemas, scripts, docs, governance, CI, or non-UI tasks | **Skip all frontend design skills completely.**                                                                                                                                                                                                                     |
| **Tier 1** | Low-impact or localized UI tweak (copy, spacing, state fix, single control)                               | Honor incumbent [DESIGN.md](../DESIGN.md) → `impeccable` (scoped polish/fix) → targeted real-browser verification with `playwright-cli`.                                                                                                                            |
| **Tier 2** | Moderate-impact UI (new screen, component flow, or multi-state surface)                                   | Read incumbent [DESIGN.md](../DESIGN.md) → **Mandatory PO Design Approval** (for new UI surfaces or structural changes) → **Implementation & Craft** (`impeccable`) → static audit (`web-design-guidelines`) → desktop/mobile verification (`playwright-cli`).      |
| **Tier 3** | High-impact UI (greenfield visual direction or major multi-surface redesign)                              | `frontend-design` (creative direction) → `impeccable` (visual system & Open `DESIGN.md` Spec proposal) → **Mandatory PO Design Approval** → **Implementation** → static audit (`web-design-guidelines`) → full-flow desktop/mobile verification (`playwright-cli`). |

### Mandatory PO Design Approval Before Implementation (Tier 2 & Tier 3)

- In **Tier 2**, present the proposed screen/flow layout, state transitions, and any token adjustments against incumbent `DESIGN.md` and obtain explicit PO approval **before** entering the **Implementation & Craft** step.
- In **Tier 3**, present the creative direction (`frontend-design`) and proposed `DESIGN.md` visual system updates (`impeccable`) and obtain explicit PO approval **before** entering the **Implementation** step.

### GAS Browser Verification Boundaries

- **Automated Offline E2E (`e2e/`):** Runs offline against the production build on the local Worker with its own local D1, and signs in by seeding a synthetic Session there (`e2e/localWorker.ts`). Calls to features still on GAS are mocked at the browser boundary (`page.route()`) with strictly synthetic fixtures (`e2e/fixtures.ts`). Never use live credentials or real individual health records in automated E2E tests. (`@axe-core/playwright` / automated WCAG 2.2 AA scans are deferred to a separate Accessibility Track.)
- **Interactive Offline Browser QA (`playwright-cli`):** Run host-level `playwright-cli` against the local Vite dev/preview server using mocked/synthetic data to inspect layout, responsive breakpoints, focus order, and UI states without contacting live GAS or Google Sheets.
- **Live GAS Browser Verification (Explicit PO Authorization Only):** Only verify against a live GAS Web App deployment when explicitly authorized for a production/staging release check. Confirm CORS behavior, the Apps Script HTTP `302` redirect to `script.googleusercontent.com`, POST-only action handling with `session_id` verification (`docs/spec.md` §3.1), fail-closed `doGet` `405` (`Issue #156`), and JSON body parsing—while never mutating production Sheets and never capturing screenshots or logs containing real personal health data (`AGENTS.md` §5.1).

---

## 3. Cross-Cutting Guardrails

- **Advisory-Only Global Design Hooks:** Host-level Global Design Hooks (such as Impeccable hooks) are self-correcting advisory aids only—they are **never a quality gate** and **never a substitute** for EPI Coverage's offline Verification Gate.
- **Never Weaken the Verification Gate:** Every code, config, or governance change must pass the active offline Verification Gate before completion. Never delete or weaken test assertions to pass a check.
- **CI Quota Honesty:** Follow `AGENTS.md` §6—treat Local Offline Verification as the primary Quality Gate and never claim CI passed if CI did not run or quota is exhausted.
- **Cross-Agent Skill Compatibility:** Shared workflows rely only on skills active across Claude Code, Codex CLI, and Antigravity:
  - **Core engineering skills (all 3 agents):** `grill-with-docs`, `grilling`, `domain-modeling`, `to-spec`, `to-tickets`, `triage`, `codebase-design`, `tdd`, `implement`, `diagnosing-bugs`, `code-review`, `pr`, `prototype`, `research`, `retro`, `wizard`, `writing-for-agents`, `setup-matt-pocock-skills`.
  - **Core frontend design 4-tool matrix (all 3 agents):** `impeccable`, `frontend-design`, `web-design-guidelines`, `playwright-cli`.
  - **Core developer utilities (all 3 agents):** `gh`, `find-docs`.
  - **Agent-optional skills (never assumed by core workflows):** `grill-me`, `improve-codebase-architecture`, `implement-spec`, `wayfinder`, `handoff`, `ask-matt`, `teach`, `to-questionnaire`, `wait-what`, `find-skills`. Use cross-agent core equivalents (`grill-with-docs`, `codebase-design`, `implement`) in shared workflows.

---

## 4. Artifact Policy (`DESIGN.md`, `CONTEXT.md`, `PRODUCT.md`, `.impeccable/`)

- **Incumbent `DESIGN.md`:** EPI Coverage already maintains a canonical root [DESIGN.md](../DESIGN.md). Respect its tokens, typography, and component rules verbatim; never silently overwrite `DESIGN.md` or invent tokens without explicit PO approval.
- **`CONTEXT.md` Is Sole Domain Vocabulary SSOT:** Keep [CONTEXT.md](../CONTEXT.md) at the repository root—**do not rename it to `GLOSSARY.md`**.
- **No `PRODUCT.md`:** Do not create `PRODUCT.md`. Prefer existing canonical documentation (`README.md`, `CONTEXT.md`, `docs/features.md`, `docs/schema.md`, `docs/spec.md`, `docs/adr/`, GitHub Issues) and never fabricate product context by guessing.
- **`.impeccable/` Runtime Artifacts:** `.impeccable/` is ignored across Git (`.gitignore`), ESLint (`eslint.config.js`) and Prettier (`.prettierignore`). Never commit `.impeccable/` runtime artifacts or enable shared Impeccable Live Mode without explicit project-level approval.

---

## 5. Governance vs. Production Release Separation

Strictly separate **Governance / Documentation / CI changes** from **Production Releases**:

- **GAS Backend Deployment:**
  - Never deploy the GAS backend for Governance-only, documentation, or CI changes.
  - Production GAS releases require explicit PO authorization, green Verification Gates, a diff of remote GAS code against the last deployed commit, and deployment to the **existing** `DEPLOYMENT_ID` via `backend/deploy.sh` (using untracked `backend/deploy.config.sh`).
- **Cloudflare Worker Deployment:**
  - Follow [deployment.md](deployment.md). Starting a production deployment requires explicit PO authorization.
- **Cloudflare Pages Deployment:**
  - Inspect Cloudflare Pages configuration read-only (host and branch integration) and obtain **explicit PO Approval** before changing Cloudflare Pages configuration or pushing/merging changes that could trigger a Cloudflare Pages production deployment.

---

## 6. One Issue per Session (`/clear`)

Work **one GitHub Issue per agent session**:

1. Start every fresh session from the durable issue record: `gh issue view <N> --repo 9GotStory/epi-coverage --comments` (never from unrecorded conversation memory).
2. Ensure every decision, verification result, and follow-up needed by later sessions is recorded durably in GitHub Issues/PRs, canonical docs, or an ADR.
3. When the issue completes its lifecycle, confirm durability and instruct the user to run `/clear` before starting the next issue.

---

## 7. Two-Layer Acceptance Verification

Major governance, toolchain, or baseline alignment releases complete **Two-Layer Acceptance Verification**:

### Layer 1 — Canonical 3-Scenario Offline Isolation Matrix

Run all 3 scenarios under real **Network Isolation permitting Loopback only** (zero external egress):

1. **Standard Offline Verification:** Full offline Verification Gate (`pnpm verify`) passes cleanly with network isolated to loopback only.
2. **No-Global-Skills / Agent Homes Isolation:** Full offline Verification Gate passes cleanly with agent home and host Global Skills paths isolated/unavailable—proving zero runtime or verification dependence on AI agents or Global Skills.
3. **`.impeccable/` Artifact Resilience:** Full offline Verification Gate passes cleanly when synthetic `.impeccable/` runtime artifacts are present locally—proving Git, ESLint, Prettier, build, and test ignore resilience.

**Additional Acceptance Evidence (Separate — Never a Substitute for the 3 Scenarios):**

- `gitleaks git --redact=100` exits `0` with strictly scoped synthetic allowlist only.
- PDPA & Synthetic Data Only verification (zero real personal health data in tracked files or fixtures).
- Artifact & Governance verification (zero bundled repository skills, `.claude/skills/` symlinks, `skills-lock.json`, or retired hygiene artifacts; `CLAUDE.md` strictly single-line `@AGENTS.md`; `DESIGN.md` and `CONTEXT.md` preserved; `ADR-0015` indexed).

### Layer 2 — Live Multi-Agent Discovery & Host Integrity

- **Live 3-Agent Discovery:** Verify **Claude Code**, **Codex CLI** (via real `codex exec`), and **Antigravity** load `AGENTS.md` / `@AGENTS.md`, discover host Global Skills with zero local shadowing, and route on-demand to `docs/agent-workflow.md`.
- **Host Integrity Proof:** Compare **SHA-256 BEFORE/AFTER** checksums of Host Global Configurations, Global Skills, and Global Design Hooks proving **0 bytes modified** (and user-local settings preserved).

---

## 8. Graceful Degradation Contract

When running on a machine where a referenced skill is missing, unavailable, or disabled on the active agent:

1. **State the gap honestly** before proceeding (name the unavailable or disabled skill clearly).
2. **Never claim or imply** that the missing skill was executed.
3. **Offer and follow the manual equivalent** matching the same discipline (for example: structured clarifying questions instead of `grill-with-docs`, manual red-green-refactor instead of `tdd`, manual Standards + Spec review instead of `code-review`, or manual responsive/accessibility checks instead of `web-design-guidelines` / `playwright-cli`), while still passing EPI Coverage's Verification Gates.

---

## 9. Optional Host Global Skills Bootstrap Guide (Manual, Opt-In)

This guide is **100% optional and manual**. Repository checkout and verification never download binaries, install skills, or mutate remote repositories automatically. Install Global Skills **only** into your machine's **host-level** global skills directory—never inside this repository.

### Verified Upstream Sources & Pinned Baseline

Aligned with the Canonical Global-First Multi-Agent & Frontend Design Baseline (`9GotStory/fedora-handbook` v1.3.1 / `d23232d` and `9GotStory/react-gas-starter-template` / `b7697c3`):

| Skill Pack / Tool         | Verified Upstream Source                      | Pinned Version / Commit                                | Scope                                                                                               |
| ------------------------- | --------------------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| **Matt Pocock Skills**    | `https://github.com/mattpocock/skills`        | `bbadaa631c37af594e5a05c9cefacd9956136b18`             | Core engineering & productivity skills (`grill-with-docs`, `tdd`, `implement`, `code-review`, etc.) |
| **Impeccable**            | `https://github.com/pbakaus/impeccable`       | `v4.13.1` (`2c8eadfe116fd49e53ac8bc7e0b90495758335e5`) | Primary frontend design execution, critique, polish, and `DESIGN.md` craft                          |
| **Frontend Design**       | `https://github.com/anthropics/skills`        | `c82f95bc9d46711013adb11f692bcd915f559ce0`             | Greenfield / Tier 3 creative direction (`skills/frontend-design/SKILL.md`)                          |
| **Web Design Guidelines** | `https://github.com/vercel-labs/agent-skills` | `5a37a6329fbad3666c3207392a6a7c0110e92efb`             | Static web interface & accessibility audit (`skills/web-design-guidelines/SKILL.md`)                |
| **Playwright CLI**        | `@playwright/cli` (npm)                       | `0.1.25`                                               | External real-browser DOM, layout, and flow verification                                            |
| **GitHub CLI Skill**      | `https://github.com/cli/cli`                  | `529111a21612ff1e29dc45e567a157df24e0e243`             | Structured `gh` CLI patterns (`skills/gh/SKILL.md`)                                                 |

### Manual Opt-In Steps (Host Level Only)

1. Install desired skills into your workstation's host-level global skills directory (linked to your active host agents) pinned to the verified commits/versions above.
2. Install `@playwright/cli@0.1.25` globally if you run Tier 1–3 interactive browser QA (do not add `@playwright/cli` to project `package.json`; automated E2E stays on `@playwright/test`).
3. Keep EPI Coverage free of bundled local skill directories (`.agents/skills/`, `.claude/skills/`), `skills-lock.json`, project hooks, and vendor configs—agents load Project Rules from [AGENTS.md](../AGENTS.md) (and [CLAUDE.md](../CLAUDE.md) via `@AGENTS.md`) while resolving skills from your host Global Skills baseline.
