import { type EpiAge, hdcSourceFields } from './vaccine/hdcSourceFields';
import type { EpiRecord } from './vaccine/types';
import type { RuleAgeGroup } from './vaccineRules';
import { z } from './zod';

/** An Individual EPI Record (`CONTEXT.md` §2) as D1 holds it (docs/schema.md, `epi_records`). */
export const storedEpiRecordSchema = z.object({
  /** Record Identity (`CONTEXT.md` §3). `cid` identifies only a record without a `pid`. */
  hoscode: z.string(),
  pid: z.string(),
  cid: z.string(),
  sex: z.string(),
  /** `yyyy-MM-dd`. */
  birth: z.string(),
  check_vhid: z.string(),
  /**
   * Every other column of the source files, as text. A column that no file had is absent; one that was
   * empty is `''`. A Vaccine Rule on an absent column cannot be evaluated, so the two must stay apart.
   */
  fields: z.record(z.string(), z.string()),
});

export type StoredEpiRecord = z.infer<typeof storedEpiRecordSchema>;

/** `GET /api/epi-records/:fiscalYear/:ageGroup`: Active Records in the order they were added. */
export const epiRecordsAnswerSchema = z.object({
  records: z.array(storedEpiRecordSchema),
  /** The As-of Date (`CONTEXT.md` §31), or `null` before the first Import. */
  as_of: z.string().nullable(),
});

export type EpiRecordsAnswer = z.infer<typeof epiRecordsAnswerSchema>;

const AGE_OF: Record<RuleAgeGroup, EpiAge> = { '1yr': 1, '2yr': 2, '3yr': 3, '5yr': 5 };

/** The record as the rule engine and the views read it: one flat object with every column of its Age Group. */
export function toEpiRecord(
  { fields, ...identity }: StoredEpiRecord,
  ageGroup: RuleAgeGroup,
): EpiRecord {
  const blank = Object.fromEntries(hdcSourceFields(AGE_OF[ageGroup]).map((field) => [field, '']));
  return {
    ...blank,
    ...{ hosname: '', name: '', lname: '' },
    ...fields,
    ...identity,
    source_columns: JSON.stringify([...Object.keys(identity), ...Object.keys(fields)]),
  };
}
