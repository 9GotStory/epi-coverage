import { isIsoCalendarDate } from '@shared/vaccine/birthWindow';
import { type SaveRules, saveRulesSchema, type StoredVaccineRule } from '@shared/vaccineRules';
import { isDeepStrictEqual } from 'node:util';
import { TARGET_AGE_OF_FIELD } from './defaultVaccineRules';

/**
 * What a save of Vaccine Rules would store, or why it is refused (docs/schema.md §9). Everything here
 * depends only on the request and the stored rules; the caller makes sure that those are still the
 * stored rules when it writes.
 */
export type SaveDecision =
  | {
      rules: StoredVaccineRule[];
      added: StoredVaccineRule[];
      edited: RuleEdit[];
      deleted: StoredVaccineRule[];
    }
  | Refused;

/** A stored rule that the save changes. */
type RuleEdit = {
  before: StoredVaccineRule;
  /** The old and the new value of every field that differs, `null` where the rule has none. */
  changes: Record<string, [old: unknown, new: unknown]>;
};

export type SaveRefusal = { status: 400 | 409; code: string; message: string };
type Refused = { refusal: SaveRefusal };

export type RuleScope = Pick<StoredVaccineRule, 'fiscal_year' | 'age_group'>;

const invalid = (message: string): Refused => ({
  refusal: { status: 400, code: 'INVALID_VACCINE_RULES_REQUEST', message },
});

/** The request was made for other rules than the stored ones, so somebody changed them since. */
const outdated = (message: string): Refused => ({
  refusal: {
    status: 409,
    code: 'RULES_CHANGED',
    message: `${message} Nothing was saved. Reload the page to see the rules as they are now.`,
  },
});

/** Somebody else wrote between the reading of the stored rules and the save. */
export const CHANGED_MEANWHILE = outdated('The Vaccine Rules changed at the same time.').refusal;

const WINDOW_DATES = 'the Birth Window must be of calendar dates yyyy-MM-dd';
const COLUMN = 'column names such as mmr1_date';
const REQUIREMENTS: Record<string, string> = {
  rule_id: 'rule_id is required',
  view_type: 'view_type must be 1 or 2',
  vaccine_group: 'vaccine_group is required',
  display_name: 'display_name is required',
  required_fields: `required_fields must be a list of at least one of ${COLUMN}`,
  logic_type: 'logic_type must be ALL, ANY or BRANCH',
  branch_alt_fields: `branch_alt_fields must be a list of ${COLUMN}, and a BRANCH rule needs at least one`,
  target_age_months: 'target_age_months must be a non-negative whole number',
  date_checks: 'date_checks could not be read',
  born_on_or_after: WINDOW_DATES,
  born_before: WINDOW_DATES,
};

/** Reads the request, or says which field of which rule is wrong. */
function readRequest(body: unknown): SaveRules | string {
  const request = saveRulesSchema.safeParse(body);
  if (request.success) return request.data;

  const [list, index, field] = request.error.issues[0]?.path ?? [];
  if (list === 'deleted_rule_ids') return 'deleted_rule_ids must be a list of rule ids';
  if (field === undefined) return 'rules must be a list of Vaccine Rules';
  const { rule_id } = (body as { rules: { rule_id?: unknown }[] }).rules[Number(index)]!;
  return `rule ${String(rule_id)}: ${REQUIREMENTS[String(field)] ?? `${String(field)} is not valid`}`;
}

/** The rules as they would be stored. What the request leaves out keeps its stored value. */
function mergeRules(
  entries: SaveRules['rules'],
  storedById: Map<string, StoredVaccineRule>,
  scope: RuleScope,
): StoredVaccineRule[] {
  return entries.map(({ target_age_months, ...entry }) => {
    const before = storedById.get(entry.rule_id);
    const date_checks = entry.date_checks ?? before?.date_checks;
    const windowSide = (side: 'born_on_or_after' | 'born_before') =>
      (entry[side] === undefined ? before?.[side] : entry[side]) ?? '';
    return {
      ...entry,
      ...scope,
      // A new rule starts a metric of its own; a stored one keeps its metric (Decision E)
      metric_key: before?.metric_key ?? entry.rule_id,
      ...(target_age_months !== undefined && { target_age_months }),
      ...(date_checks && { date_checks }),
      born_on_or_after: windowSide('born_on_or_after'),
      born_before: windowSide('born_before'),
    };
  });
}

/** Compares every field a rule has, so that a new setting cannot be forgotten here. */
function changesOf(before: StoredVaccineRule, after: StoredVaccineRule): RuleEdit['changes'] {
  const fields = Object.keys({ ...before, ...after }) as (keyof StoredVaccineRule)[];
  return Object.fromEntries(
    fields
      // Not as JSON text: a migrated rule may have the keys of its date_checks in another order
      .filter((field) => !isDeepStrictEqual(before[field], after[field]))
      .map((field) => [field, [before[field] ?? null, after[field] ?? null]]),
  );
}

const columnsOf = (rule: StoredVaccineRule) => [...rule.required_fields, ...rule.branch_alt_fields];

const MAX_PAIRS = 500;

function dateCheckProblem(rule: StoredVaccineRule, knownColumns: Set<string>) {
  if (!rule.date_checks) return undefined;
  const own = columnsOf(rule);
  for (const list of ['same_day_pairs', 'ordered_pairs'] as const) {
    const pairs = rule.date_checks[list];
    if (pairs.length > MAX_PAIRS) return `date_checks.${list} has more than ${MAX_PAIRS} pairs`;
    const seen = new Set<string>();
    for (const { field, other_field } of pairs) {
      const pair = [field, other_field];
      const name = `the pair ${pair.join(' and ')} in date_checks.${list}`;
      if (field === other_field) return `${name} is of one column`;
      if (!pair.every((column) => knownColumns.has(column))) return `${name} has an unknown column`;
      if (!pair.some((column) => own.includes(column))) return `${name} has no column of this rule`;
      // Only an ordered pair means something else the other way round
      const id = (list === 'same_day_pairs' ? pair.sort() : pair).join('|');
      if (seen.has(id)) return `${name} is there twice`;
      seen.add(id);
    }
  }
  return undefined;
}

function birthWindowProblem({ born_on_or_after, born_before }: StoredVaccineRule) {
  if ([born_on_or_after, born_before].some((side) => side && !isIsoCalendarDate(side))) {
    return WINDOW_DATES;
  }
  if (born_on_or_after && born_before && born_on_or_after >= born_before) {
    return 'the Birth Window must begin before it ends';
  }
  return undefined;
}

export function decideSave(
  body: unknown,
  stored: StoredVaccineRule[],
  scope: RuleScope,
): SaveDecision {
  const request = readRequest(body);
  if (typeof request === 'string') return invalid(request);
  const { rules: entries, deleted_rule_ids: deletedIds } = request;
  const storedById = new Map(stored.map((rule) => [rule.rule_id, rule]));

  const ids = new Set<string>();
  for (const { rule_id } of entries) {
    if (ids.has(rule_id)) return invalid(`rule ${rule_id} is in the request twice`);
    if (deletedIds.includes(rule_id)) return invalid(`rule ${rule_id} is both saved and deleted`);
    ids.add(rule_id);
  }

  // Every rule that goes is named: none disappears because a page did not know it
  const unknown = deletedIds.find((id) => !storedById.has(id));
  if (unknown !== undefined) {
    return outdated(`Rule ${unknown} is not a rule of this Fiscal Year and Age Group.`);
  }
  const unnamed = stored.find(({ rule_id }) => !ids.has(rule_id) && !deletedIds.includes(rule_id));
  if (unnamed) {
    return outdated(`The stored rule ${unnamed.rule_id} is missing from the request.`);
  }
  if (entries.length === 0) {
    return invalid('an Age Group cannot be left with no rules; deactivate a rule instead');
  }

  for (const { rule_id, metric_key } of entries) {
    const before = storedById.get(rule_id);
    if (metric_key === undefined || metric_key === before?.metric_key) continue;
    // Deleting a rule ends its metric, so a page that still has the rule cannot bring it back
    if (!before) {
      return outdated(`Rule ${rule_id} is not stored, so it cannot have a metric_key.`);
    }
    return invalid(`rule ${rule_id}: metric_key cannot be changed`);
  }

  const rules = mergeRules(entries, storedById, scope);
  const knownColumns = new Set([
    ...Object.keys(TARGET_AGE_OF_FIELD),
    ...[...stored, ...rules].flatMap(columnsOf),
  ]);
  const activeNames = new Set<string>();
  for (const rule of rules) {
    const problem = dateCheckProblem(rule, knownColumns) ?? birthWindowProblem(rule);
    if (problem) return invalid(`rule ${rule.rule_id}: ${problem}`);
    if (!rule.is_active) continue;
    // Results are keyed by display_name, so the second rule would be counted twice (Issue #80)
    const name = rule.display_name.trim();
    if (activeNames.has(`${rule.view_type}|${name}`)) {
      return invalid(
        `rule ${rule.rule_id}: view ${rule.view_type} has another active rule named "${name}"`,
      );
    }
    activeNames.add(`${rule.view_type}|${name}`);
  }

  return {
    rules,
    added: rules.filter((rule) => !storedById.has(rule.rule_id)),
    edited: rules.flatMap((rule) => {
      const before = storedById.get(rule.rule_id);
      if (!before) return [];
      const changes = changesOf(before, rule);
      return Object.keys(changes).length > 0 ? [{ before, changes }] : [];
    }),
    deleted: stored.filter((rule) => deletedIds.includes(rule.rule_id)),
  };
}
