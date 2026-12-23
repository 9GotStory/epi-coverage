# Issue Tracker: GitHub Issues (Sole SSOT)

GitHub Issues (`9GotStory/epi-coverage`) managed through the `gh` CLI is the **sole Single Source of Truth (SSOT)** for specs, tickets, decisions, and tracking in EPI Coverage.

**No `.scratch/` local fallback:** Do not create or use `.scratch/` local markdown issue files as an issue tracker fallback. If GitHub access is unavailable, stop and report the block to the Product Owner instead of creating a parallel local tracker.

---

## Target Repository Safety Rules

- **Verify before operating:** Before **any** GitHub Issues, Labels, or PR operation (reading, listing, creating, editing, commenting, labeling, assigning, or closing), verify the Target Repository:

  ```bash
  gh repo view --json nameWithOwner
  git remote -v
  ```

  Confirm that the resolved repository is **`9GotStory/epi-coverage`**. If it resolves to any other repository, stop immediately and confirm with the user before proceeding.

- **Explicit `--repo` targeting:** Always pass `--repo 9GotStory/epi-coverage` explicitly on every `gh` Issues, Labels, and PR command, and use `repos/9GotStory/epi-coverage/...` explicitly in `gh api` paths so fork or upstream defaults can never misroute reads or writes.
- **Never write to upstream templates or skill repos:** Never file issues, post comments, or create labels in `9GotStory/react-gas-starter-template`, `9GotStory/fedora-handbook`, `mattpocock/skills`, or any other upstream repository.
- **No automatic remote creation during bootstrap:** Setup or governance updates must never automatically create GitHub Issues or Labels on the remote repository without explicit authorization.

---

## Conventions (GitHub)

- **Create an issue:** `gh issue create --repo 9GotStory/epi-coverage --title "..." --body "..."` (use a heredoc for multi-line bodies).
- **Read an issue:** `gh issue view <number> --repo 9GotStory/epi-coverage --json number,title,body,labels,comments` (or `--comments` for human-readable terminal output).
- **List issues:** `gh issue list --repo 9GotStory/epi-coverage --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--label` and `--state` filters.
- **Sub-issues (Parent/Child hierarchy):** `gh issue create --repo 9GotStory/epi-coverage --parent <parent> ...`, or `gh issue edit <parent> --repo 9GotStory/epi-coverage --add-sub-issue <child>` afterwards (`gh` 2.94+). Older `gh`: `gh api --method POST repos/9GotStory/epi-coverage/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>` (numeric database id). Also include `Part of #<parent>` at the top of the child body for human readability.
- **GitHub Native Blocking Dependencies:** Use GitHub's native issue dependencies as the canonical, UI-visible blocking representation:
  - Add an edge on create: `gh issue create --repo 9GotStory/epi-coverage --blocked-by <n>,<n> ...`
  - Add an edge on edit: `gh issue edit <child> --repo 9GotStory/epi-coverage --add-blocked-by <blocker>` (`gh` 2.94+)
  - API fallback: `gh api --method POST repos/9GotStory/epi-coverage/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`, where `<blocker-db-id>` is the blocker's numeric database id (`gh api repos/9GotStory/epi-coverage/issues/<n> --jq .id`, _not_ `#number` or `node_id`).
  - A ticket is unblocked only when every blocker is closed.
- **Count open blockers:** `gh api repos/9GotStory/epi-coverage/issues/<n> --jq .issue_dependencies_summary.blocked_by` (open blockers only; `0` means startable), or `gh issue view <n> --repo 9GotStory/epi-coverage --json blockedBy --jq '[.blockedBy.nodes[] | select(.state == "OPEN")] | length'`.
- **Comment on an issue:** `gh issue comment <number> --repo 9GotStory/epi-coverage --body "..."`.
- **Apply / remove labels:** `gh issue edit <number> --repo 9GotStory/epi-coverage --add-label "..."` / `--remove-label "..."`.
- **Close:** Post the closing explanation with `gh issue comment <number> --repo 9GotStory/epi-coverage --body "..."`, then run `gh issue close <number> --repo 9GotStory/epi-coverage`. (On an already-closed issue, `gh issue close --comment` drops the comment and still exits `0`.)

---

## Pull Requests as a Triage Surface

**PRs as a request surface: no.**

GitHub shares one number space across issues and PRs, so when resolving an ambiguous `#N`, check `gh issue view <N> --repo 9GotStory/epi-coverage` or `gh pr view <N> --repo 9GotStory/epi-coverage` explicitly.

---

## Skill Dispatch Rules

- **When a skill says "publish to the issue tracker":** Verify the Target Repository (`9GotStory/epi-coverage`) and create a GitHub issue with `--repo 9GotStory/epi-coverage`. Never write to `.scratch/`.
- **When a skill says "fetch the relevant ticket":** Verify the Target Repository (`9GotStory/epi-coverage`) and run `gh issue view <number> --repo 9GotStory/epi-coverage --json number,title,body,labels,comments` (or `--comments`).
