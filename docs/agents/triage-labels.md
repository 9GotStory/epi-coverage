# Triage Labels

The Matt Pocock engineering skills speak in terms of five canonical triage roles. This file maps those roles to the actual label strings used in EPI Coverage's GitHub Issues tracker (`9GotStory/epi-coverage`).

| Label in mattpocock/skills | Label in our tracker | Meaning                                  |
| -------------------------- | -------------------- | ---------------------------------------- |
| `needs-triage`             | `needs-triage`       | Maintainer needs to evaluate this issue  |
| `needs-info`               | `needs-info`         | Waiting on reporter for more information |
| `ready-for-agent`          | `ready-for-agent`    | Fully specified, ready for an AFK agent  |
| `ready-for-human`          | `ready-for-human`    | Requires human implementation            |
| `wontfix`                  | `wontfix`            | Will not be actioned                     |

When a skill mentions a role (for example, "apply the AFK-ready triage label"), use the corresponding label string from the **Label in our tracker** column.

## Bootstrap & Remote Label Safety

- **No automatic remote creation during bootstrap:** Governance setup or repository initialization must never automatically create or modify labels on the remote GitHub repository.
- **Explicit creation with Target Repository verification:** Before creating any missing label, verify the Target Repository (`gh repo view --json nameWithOwner` → `9GotStory/epi-coverage`) and pass `--repo 9GotStory/epi-coverage` explicitly:

  ```bash
  gh label create <name> --repo 9GotStory/epi-coverage
  ```
