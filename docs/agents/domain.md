# Domain Docs

How engineering skills consume EPI Coverage's domain documentation when exploring the codebase. This repository uses a **single-context** layout with root `CONTEXT.md` and root `docs/adr/`.

## Before Exploring, Read These

- **`CONTEXT.md`** at the repo root — the **sole Domain Vocabulary SSOT** for EPI Coverage. **Do not rename `CONTEXT.md` to `GLOSSARY.md`**, and **do not create `PRODUCT.md`**.
- **`docs/adr/`** — read ADRs (`ADR-0001`–`ADR-0015`) that touch the area you are about to work in.

This is a single-context repo: no `CONTEXT-MAP.md` / `GLOSSARY-MAP.md` and no per-context `docs/adr/` directories.

If a needed domain term or decision is not yet captured, use `/domain-modeling` (directly or via `/grill-with-docs`) lazily when terms or decisions are actually resolved.

`CONTEXT.md` is vocabulary only. Business rules, data contracts, technical architecture, and the UI design system have their own canonical documents — see the source-of-truth index in [AGENTS.md](../../AGENTS.md).

## File Structure

Single-context repo:

```text
/
├── AGENTS.md
├── CLAUDE.md
├── CONTEXT.md
├── DESIGN.md
├── docs/
│   ├── agent-workflow.md
│   ├── adr/
│   │   ├── README.md
│   │   ├── 0001-use-google-apps-script-and-google-sheets.md
│   │   └── ...
│   └── agents/
│       ├── domain.md
│       ├── issue-tracker.md
│       └── triage-labels.md
├── frontend/
└── backend/
```

## Use the Glossary's Vocabulary

When your output names a domain concept (in an issue title, refactor proposal, hypothesis, or test name), use the exact term as defined in `CONTEXT.md`. Do not drift to synonyms `CONTEXT.md` explicitly avoids.

If the concept you need is not in `CONTEXT.md` yet, that is a signal: either you are inventing language the project does not use (reconsider) or there is a real domain gap (note it for `/domain-modeling`).

## Flag ADR Conflicts

If your output contradicts an existing Accepted ADR, surface the conflict explicitly rather than silently overriding:

> _Contradicts ADR-0006 (vaccine rules sheet is staff-owned primary source), but worth reopening because…_
