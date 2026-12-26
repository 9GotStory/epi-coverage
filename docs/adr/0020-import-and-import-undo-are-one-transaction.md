# ADR-0020: Import and Import Undo Are Each One Transaction

- Status: Accepted
- Date: 2026-12-24
- Recorded retrospectively: no
- Supersedes: ADR-0010, ADR-0011, ADR-0012
- Superseded by: none

## Context

Google Sheets has no transactions. An Import (`CONTEXT.md` §27) therefore reached the backend as chunks of 500 rows, and each step could fail with the steps before it kept. Three ADRs exist to survive that: the last chunk finalizes the Batch (ADR-0011), a lost Audit Log event is rebuilt from the receipt (ADR-0012), and an Import Undo first writes its plan so that it can be finished later (ADR-0010).

D1 (ADR-0016) runs the statements of one `batch()` as [one transaction](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch): when one statement fails, all of them are rolled back. The largest file of the district is about 1.4 MB, which fits in one request.

## Decision

1. **An Import is one request and one transaction.** The browser sends the whole file. The Worker reads, normalises and validates it, and writes the Batch, every record change and the one `cleanup_epi_data` event together, or nothing.
2. **There is no unfinished Batch.** A Batch has no status. Chunks, the `uploading` state, receipt markers and the rebuilding of events are gone.
3. **Preflight stays mandatory (ADR-0007) and keeps nothing.** It answers a fingerprint: a SHA-256 of the file, its name, the Fiscal Year, the Age Group, the import mode and the administrator. The confirmation sends the file again with the fingerprint. The Worker computes the fingerprint again, repeats the whole check, and compares the typed numbers with the counts of that moment, so a client can skip nothing.
4. **A confirmation carries a command reference that the client makes up, and it becomes the Batch id.** The same reference with the same fingerprint answers the original outcome and writes nothing. With another fingerprint it is refused. After a Lost Response (`CONTEXT.md` §50) the client sends the same confirmation again.
5. **Batches of one Fiscal Year and Age Group are numbered**, and the number is unique. A confirmation claims the number after the latest Batch it saw. Of two that were decided on the same records only one can commit.
   - **Amended 2026-12-24 (Issue #248):** the number no longer decides this, because it also refused Imports of other facilities and missed what happened between the Preflight and the confirmation. The Preflight now answers `progress`: how many Batches and Import Undos have touched its facilities in this Fiscal Year and Age Group. The confirmation brings it back. The statement that writes the Batch counts again inside the transaction and gives the Batch a number only when the count is the same. Without a number the Batch cannot be written, and everything is rolled back. This is how a Stale Preflight (`CONTEXT.md` §52) is refused.
6. **Import Undo is one transaction too.** Undoing a Batch changes the records, marks the Batch and writes `undo_epi_import` together, or nothing.
   - **Amended 2026-12-24 (Issue #249):** one condition decides whether a Batch can be undone (ADR-0009). The preview reads it, and the statement that marks the Batch reads it again inside the transaction. A Batch that cannot be undone any more loses its number, which the table refuses, so everything is rolled back. The condition also requires that the stored records match the counts of the Batch. The request therefore brings no numbers from the preview: what it undoes is always what the Batch did. It needs no command reference either, because a Batch is undone at most once.
7. **The Dashboard Summaries belong to the transaction that changes the records.**
   - **Added 2026-12-24 (Issue #252):** the Worker computes the summaries (`CONTEXT.md` §44) of the records as they will be, before the transaction, because the rule engine cannot run inside it. The transaction then also checks that every Batch, Import Undo and Vaccine Rule of the Fiscal Year and Age Group is still what the summaries were computed from. If not, it writes nothing, and the Worker computes and writes again, at most five times. An Import of another Facility therefore never makes a Preflight stale, but its records are always counted. A Summary Regeneration (§45) writes under the same condition for the whole Fiscal Year. It removes the summaries of an Age Group without Active Records, which ADR-0010 did not allow because a failed reading of a sheet could look like an empty one.
   - **Added 2026-12-26 (Issue #291):** the summaries also belong to the transaction that changes the Vaccine Rules of the current or a later Fiscal Year. The Worker computes them under the rules as they will be. If a Batch or an Import Undo of that scope commits meanwhile, it computes and writes again. If the rules themselves changed, it refuses the request as before and writes nothing. Time also changes results, so a Cron Trigger runs a Summary Regeneration of the current Fiscal Year every day, shortly after midnight in Thailand. Neither touches an earlier Fiscal Year: that would evaluate its children on the current day and replace a figure that may have been reported.

What the superseded ADRs protected still holds:

| Invariant                                                                                     | From     | Held now by                         |
| --------------------------------------------------------------------------------------------- | -------- | ----------------------------------- |
| A Batch is complete or does not count                                                         | ADR-0011 | The transaction                     |
| No step between writing and finishing belongs to the client                                   | ADR-0011 | One request                         |
| A repeated request never writes twice and reports the original counts                         | ADR-0011 | The command reference               |
| Exactly one `cleanup_epi_data` event per Batch, naming who imported, at the time of the Batch | ADR-0012 | The transaction                     |
| A reversal is complete before it counts, and is recorded once                                 | ADR-0010 | The transaction                     |
| No Import writes to records whose reversal is unfinished                                      | ADR-0010 | An unfinished reversal cannot exist |

## Rationale

- Recovery steps are code that runs only after a failure, so they are the least tested. A transaction needs none.
- Repeating the check at the confirmation costs a second reading of the file. In return the server stores no state between the two requests, an abandoned Preflight leaves nothing behind, and typed numbers are always compared with current data.
- An UPDATE that matches no row does not fail a D1 batch, so a condition inside the statements could commit half of an Import without notice. A missing number makes the conflict an error, and an error rolls everything back.
- `progress` is a count, not a time, so two changes in the same millisecond still differ (Issue #177). It only grows: a Batch is never deleted and is undone at most once.

## Consequences

- Every record change of an Import has to fit in one D1 batch, which may take [30 seconds](https://developers.cloudflare.com/d1/platform/limits/). Rows are written 200 to a statement, as one JSON parameter.
- Reading a workbook takes CPU time in the Worker. The Workers Free plan allows [10 ms per request](https://developers.cloudflare.com/workers/platform/limits/#cpu-time), which is not enough for a district file; the plan of the account has to allow more before Import is used.
- `upload_excel` and `confirm_epi_import` events are no longer written. The one event of the Batch holds their counts and typed numbers.
- Computing the summaries takes CPU time that grows with the children of the Age Group in the whole district, not with the file.
- Vaccine Rules of the current or a later Fiscal Year cannot be saved while the summaries of their scope cannot be computed or written.
- A daily regeneration that succeeds changes data without an Audit Log event. The weekly backup recognises changed data by new events, so the two must not run at the same time.
- An unfinished Import Undo (ADR-0010) can only come from the old platform. The migration refuses to start while one exists (Issue #257).

## Alternatives Considered

- **Keep chunks and receipts on D1.** Rejected: it keeps every recovery step for failures that a transaction removes.
- **Store the Preflight and confirm by its id.** Rejected: the file would have to be stored too, or be sent again anyway, and abandoned Preflights with individual-level data would need cleaning up.
- **Let the browser read the file and send rows.** Rejected: the server would have to trust the client for normalising and for the types of identifiers.
- **Use the fingerprint as the reference.** Rejected: importing the same file again later is a legitimate new Import.

## References

- Issues #229, #247, #248, #249, #252, #291
- `../../migrations/0007_create_import_batches.sql`, `../../migrations/0008_add_import_undone_at.sql`, `../../src/worker/imports.ts`, `../../src/worker/importPlan.ts`, `../../src/worker/importUndo.ts`, `../../src/worker/summaries.ts`, `../../src/worker/dailySummaries.ts`, `../../src/worker/vaccineRules.ts`, `../../src/shared/import/`
- `../features.md` §2, `../schema.md` §2.2, `../spec.md` §3.1, `../../CONTEXT.md` §27, §28, §44, §45, §47, §48, §50, §52
- ADR-0007, ADR-0009, ADR-0016, ADR-0018, ADR-0019
