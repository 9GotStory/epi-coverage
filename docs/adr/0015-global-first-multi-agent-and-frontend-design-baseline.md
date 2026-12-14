# ADR-0015: Global-First Multi-Agent and Frontend Design Baseline

* Status: Accepted
* Date: 2026-12-14
* Recorded retrospectively: no
* Supersedes: none
* Superseded by: none

## Context

EPI Coverage previously concentrated 419 lines of project rules in `CLAUDE.md`, bundled 12 Matt Pocock skills in `.agents/skills/` with 12 `.claude/skills/` POSIX symlinks and a root `skills-lock.json`, and enforced a rigid all-stage workflow in `docs/agents/workflow.md`.

That layout created three operational problems across the three active workstation coding agents (**Claude Code**, **Codex CLI**, and **Antigravity**):

1. **Global Skill Shadowing & Cross-Agent Asymmetry:** Bundled repository skills shadowed host-level Global Skills on Codex CLI and Antigravity, depended on POSIX symlinks for Claude Code, and drifted away from the host 4-tool Frontend Design Matrix (`impeccable`, `frontend-design`, `web-design-guidelines`, `playwright-cli`), the 3-Tier Impeccable UI Overlay, Mandatory PO Design Approval Gate, and Advisory-only Global Design Hooks baseline (`9GotStory/fedora-handbook` v1.3.1 / `d23232d`, `9GotStory/react-gas-starter-template` / `b7697c3`).
2. **Monolithic Instruction Maintenance & Drift Risk:** Keeping full project rules directly inside `CLAUDE.md` meant non-Claude agents lacked a canonical `AGENTS.md` SSOT, while running `setup-matt-pocock-skills` risked overwriting adapter conventions.
3. **Issue-Tracker Governance Gaps:** Repository agent metadata lacked mandatory Target Repository verification, explicit `--repo` targeting, GitHub Native Blocking Dependencies, and remote label bootstrap safety.

At the same time, EPI Coverage is a live public-health immunization system with non-negotiable domain, PDPA, schema, auth, and deployment invariants (`ADR-0001`–`ADR-0014`, `CONTEXT.md`, `DESIGN.md`, `docs/features.md`, `docs/schema.md`, `docs/spec.md`) that must remain completely intact.

## Decision

1. **3-Layer Governance Separation:**
   * **Layer 1 (Host Global — Untouched):** Host Global Rules, Global Skills, Global Design Hooks, and user-local settings (such as `.claude/settings.local.json`) stay on the workstation and are never modified by repository tasks.
   * **Layer 2 (Project Rules SSOT):** Root `AGENTS.md` becomes the single canonical source of truth for EPI Coverage project rules and all EPI hard guardrails across Claude Code, Codex CLI, and Antigravity. Root `CLAUDE.md` is reduced strictly to a single-line cross-platform import (`@AGENTS.md`), protected by an explicit `setup-matt-pocock-skills` override rule forbidding edits to `CLAUDE.md`.
   * **Layer 3 (Read-on-Demand Playbook):** Proportional execution workflows (Matt Pocock 6-task-type matrix), Impact-Driven Impeccable 3-Tier UI Overlay (explicitly sequencing the **Implementation Step after Mandatory PO Design Approval** in both Tier 2 and Tier 3), Advisory-only Global Design Hooks, GAS browser verification boundaries, Governance vs Production Release separation, One Issue per Session (`/clear`), Two-Layer Acceptance Verification, Graceful Degradation, and a manual opt-in host Global Skills bootstrap guide live in `docs/agent-workflow.md`. The legacy `docs/agents/workflow.md` is retired.
2. **Zero-Bundled Repository Skills:** Retire `.agents/skills/`, `.claude/skills/` symlinks, and `skills-lock.json` from Git tracking without touching Host Global Skills, Global Design Hooks, user-local settings, or local untracked datasets (`EPI-*YEAR.json`).
3. **GitHub Issues as Sole SSOT (No `.scratch/` Fallback):** Align `docs/agents/issue-tracker.md`, `docs/agents/triage-labels.md`, and `docs/agents/domain.md` on GitHub Issues (`9GotStory/epi-coverage`) as the sole SSOT with mandatory Target Repository verification, explicit `--repo 9GotStory/epi-coverage` targeting, GitHub Native Blocking Dependencies, and remote label bootstrap safety—explicitly forbidding `.scratch/` local fallback.
4. **`.impeccable/` Ignore Hygiene:** Add `.impeccable/` ignore entries to root `.gitignore` and `frontend/.oxlintrc.json` so runtime design artifacts never pollute Git status or lint runs.
5. **EPI-Specific Canonical Preservations:**
   * Keep `CONTEXT.md` as the sole Domain Vocabulary SSOT (do not rename to `GLOSSARY.md`) and do not create `PRODUCT.md`.
   * Keep `DESIGN.md` verbatim line-for-line unless explicitly updated with PO approval.
   * Preserve `ADR-0001` through `ADR-0014`, all application code, dependencies, Plain JS GAS architecture, Oxlint, and all public-health/PDPA/auth/import guardrails unchanged (with `@axe-core/playwright` deferred to a separate Accessibility Track).

## Rationale

* **Single SSOT without shadowing:** Loading one `AGENTS.md` (via `@AGENTS.md` in `CLAUDE.md`) eliminates cross-agent instruction drift, while removing bundled repository skills eliminates local shadowing of host Global Skills and POSIX symlink fragility.
* **Proportional rigor without weakening guardrails:** Moving workflow and UI tier details into read-on-demand `docs/agent-workflow.md` keeps everyday project rules concise while preserving mandatory PO Design Approval for Tier 2/Tier 3 UI work and keeping all EPI public-health, PDPA, RBAC, and Sheets invariants front-and-center in `AGENTS.md`.
* **Zero runtime dependency on AI tooling:** Machines without AI agents or Global Skills remain fully capable of testing, linting, building, and verifying EPI Coverage offline; agents without a skill degrade gracefully under the Graceful Degradation contract.
* **Domain continuity:** Retaining `CONTEXT.md`, `DESIGN.md`, and GitHub Issues as sole SSOT avoids breaking existing canonical links, ADRs, and operational traceability.

## Consequences

* **Required:** Future instruction updates and `setup-matt-pocock-skills` runs must edit only `AGENTS.md` and never overwrite `CLAUDE.md` (`@AGENTS.md`).
* **Required:** All `gh` issue/label/PR operations must verify the Target Repository (`9GotStory/epi-coverage`) and pass `--repo 9GotStory/epi-coverage` explicitly.
* **Required:** Tier 2 and Tier 3 UI changes must obtain explicit PO Design Approval before entering the Implementation step; Global Design Hooks remain advisory-only and never replace Verification Gates.
* **Preserved:** `ADR-0001`–`ADR-0014`, `CONTEXT.md`, `DESIGN.md`, application business logic, Google Sheets schemas, and `backend/deploy.sh` deployment contracts are unchanged.
* **Trade-off:** Contributors who want the automated skill commands must opt in at the host level (documented in `docs/agent-workflow.md` §9) rather than receiving vendored copies from the repository; without them, the Graceful Degradation contract applies.

## Alternatives Considered

* **Keep bundled `.agents/skills/`, `.claude/skills/` symlinks, `skills-lock.json`, and monolithic `CLAUDE.md`:** Rejected because vendored skills shadow host Global Skills on Codex CLI and Antigravity, depend on POSIX symlinks, and drift from the 4-tool Frontend Design baseline.
* **Adopt starter-template `GLOSSARY.md` rename, `PRODUCT.md`, and `.scratch/` issue-tracker fallback verbatim:** Rejected because EPI Coverage already has canonical `CONTEXT.md` referenced across 14 Accepted ADRs, rich canonical product/business docs (`docs/features.md`, `docs/schema.md`, `docs/spec.md`), and an active GitHub Issues SSOT where a `.scratch/` fallback would split operational history.
* **Maintain per-agent instruction files or project-level hooks:** Rejected because duplicating rules or hooks across agent-specific files reintroduces drift without improving over `AGENTS.md` + `@AGENTS.md` + host Global Hooks.

## References

* `../../AGENTS.md` — Layer 2 Project Rules SSOT
* `../../CLAUDE.md` — Single-line Claude Code adapter (`@AGENTS.md`)
* `../agent-workflow.md` — Layer 3 read-on-demand execution workflow and 3-Tier UI overlay
* `../agents/issue-tracker.md`, `../agents/triage-labels.md`, `../agents/domain.md`
* Canonical baseline: `9GotStory/fedora-handbook` v1.3.1 (`d23232d`) and `9GotStory/react-gas-starter-template` (`b7697c3`, `ADR-0008`)
* Parent Spec Issue `#203`, Implementation Ticket `#204`
