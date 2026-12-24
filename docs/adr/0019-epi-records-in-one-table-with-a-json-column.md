# ADR-0019: Individual EPI Records Are One Table with a JSON Column for Source Fields

- Status: Accepted
- Date: 2026-12-24
- Recorded retrospectively: no
- Supersedes: none
- Superseded by: none

## Context

On Google Sheets each Age Group has its own sheet with one column per HDC field. D1 allows [100 columns per table](https://developers.cloudflare.com/d1/platform/limits/). With the system columns, the sheets have from 104 (1 year) to 137 (5 years), so none of them fits.

The columns that HDC exports also change: `docs/hdc-column-upgrade.md` describes one such change. On Sheets a separate `source_columns` list says which columns a record's files had, because a sheet cannot tell a column that was empty from one that never existed. A Vaccine Rule on a column that never existed cannot be evaluated; on an empty one the dose is missing.

## Decision

1. **All four Age Groups share the table `epi_records`.** `age_group` and `fiscal_year` are columns.
2. **What the database itself works with is a column:** the Record Identity (`CONTEXT.md` §3), Age Group, Fiscal Year, Active Record state and the Batch references. A unique index holds the Record Identity, so the same person cannot be stored twice in a scope.
3. **Every other source field is in one JSON object, `fields`.** Every value is text. A key that is present, even with `''`, means that a source file had the column; an absent key means that none did. This takes the place of `source_columns`.
4. **Vaccine Rules are not evaluated in SQL.** The shared rule engine reads the record as one flat object, which `toEpiRecord` in `src/shared/epiRecords.ts` builds.
5. **The As-of Date belongs to an Age Group and Fiscal Year.** `cleanup_epi_data` events carry both in columns of `audit_logs`. On Sheets it was the time of the latest Import of any table (ADR-0012), so importing one Age Group made the other three look newly updated. The rest of ADR-0012 stands: one event per finalized Batch, with the time of its Finalize.

## Rationale

- The rule engine always reads whole records of one Age Group and Fiscal Year. No query filters by a dose, so a column per dose would gain nothing.
- A new HDC column needs a change to the list of accepted fields, not a migration.
- Keeping "empty" and "never existed" in the data itself removes a list that could disagree with it.

## Consequences

- D1 checks the types and the identity, but not what is inside `fields`. Whoever writes a record (Import, the migration from Sheets) must accept only known fields and write only text.
- A query on a single dose would need JSON functions and could use no index.
- The unique index makes D1 refuse data that Sheets accepted. A stored record whose only identifier is a masked CID, or which has no valid birth date, has to be corrected before it can be migrated.
- An export shows the columns in the order of `hdcSourceFields`, which a test keeps equal to the sheets.

## Alternatives Considered

- **One table per Age Group with a column per field.** Not possible: every one exceeds the limit.
- **Doses in a table of their own, one row per dose.** Rejected: a district has thousands of children with up to 30 doses each. Every read would join them back into the record that the rule engine needs.
- **The whole record in JSON.** Rejected: the database could not guard the Record Identity or read one Facility on its own.
- **Keep `source_columns` beside the values.** Rejected: two statements of one fact.

## References

- Issues #229, #245
- `../../migrations/0006_create_epi_records.sql`, `../../src/worker/epiRecords.ts`, `../../src/shared/epiRecords.ts`
- `../schema.md` §2, `../../CONTEXT.md` §2, §3, §31
- ADR-0002, ADR-0006, ADR-0012, ADR-0016
