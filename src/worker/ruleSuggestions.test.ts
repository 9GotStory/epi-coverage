/** Issue #246 — suggested Target Ages and Vaccine Date Checks over HTTP. All data is synthetic. */
import { ruleSuggestionsAnswerSchema } from '@shared/vaccineRules';
import { beforeEach, describe, expect, it } from 'vitest';
import { answerTo, givenRecord, resetRecords } from './test/epiRecords';
import { type Browser, browser, signedInAs } from './test/signIn';
import { admin, AGE_GROUPS, codeOf, eventsSeenBy, givenRule, yearOf } from './test/vaccineRules';

const ask = (tab: Browser, body: unknown) => tab.post('/api/vaccine-rules/suggestions', body);

/** A rule as far as a suggestion needs it. */
const rule = (rule_id: string, required_fields: string[], branch_alt_fields: string[] = []) => ({
  rule_id,
  required_fields,
  branch_alt_fields,
});

const suggestionsFor = async (rules: unknown[], tab?: Browser) => {
  const response = await ask(tab ?? (await admin()), { rules });
  expect(response.status).toBe(200);
  return ruleSuggestionsAnswerSchema.parse(await response.json()).suggestions;
};

beforeEach(resetRecords);

describe('POST /api/vaccine-rules/suggestions', () => {
  it.each([
    ['of its one dose', ['mmr1_date'], [], 9],
    ['at birth', ['bcg_date'], [], 0],
    ['of the latest Required Field', ['rv21_date', 'rv22_date'], [], 4],
    ['of the latest dose of the Alternative Branch', ['rv21_date'], ['rv31_date', 'rv33_date'], 6],
    [
      'of 1 year for LAJE dose 1 or two inactivated JE doses',
      ['j11_date'],
      ['je1_date', 'je2_date'],
      12,
    ],
    ['that keeps je2 after a je1 in another rule', ['je2_date'], [], 13],
    ['by age and not by column number: hbv3 is the dose at 6 months', ['hbv3_date'], [], 6],
    ['by age and not by column number: hbv4 is the dose at 4 months', ['hbv4_date'], [], 4],
    ['of the columns it knows', ['newvac1_date', 'dtp4_date'], [], 18],
    ['not at all for a column it does not know', ['newvac1_date'], [], null],
    ['not at all for a column that staff are still typing', ['mm'], [], null],
    ['not at all for a name that every JavaScript object has', ['constructor'], [], null],
  ])('suggests the Target Age %s', async (_what, required, alternative, months) => {
    const [suggestion] = await suggestionsFor([rule('draft', required, alternative)]);
    expect(suggestion).toMatchObject({ rule_id: 'draft', target_age_months: months });
  });

  it('suggests the Same-Day Pairs and Ordered Pairs with the doses of the same series in the other rules', async () => {
    const suggestions = await suggestionsFor([
      rule('hbv 4 months', ['hbv4_date']),
      rule('hbv 6 months', ['hbv3_date']),
      rule('bcg', ['bcg_date']),
      rule('hbv at birth', ['hbv1_date']),
      rule('rota', ['rv21_date', 'rv22_date'], ['rv31_date', 'rv32_date']),
    ]);

    const pairsOf = (...pairs: [string, string][]) =>
      pairs.map(([field, other_field]) => ({ field, other_field }));
    const checks = (allow_on_birth: boolean, pairs: ReturnType<typeof pairsOf>) => ({
      before_birth: true,
      allow_on_birth,
      same_day_pairs: pairs,
      ordered_pairs: pairs,
    });
    expect(suggestions.map(({ rule_id, date_checks }) => [rule_id, date_checks])).toEqual([
      [
        'hbv 4 months',
        checks(false, pairsOf(['hbv4_date', 'hbv3_date'], ['hbv1_date', 'hbv4_date'])),
      ],
      [
        'hbv 6 months',
        checks(false, pairsOf(['hbv4_date', 'hbv3_date'], ['hbv1_date', 'hbv3_date'])),
      ],
      ['bcg', checks(true, [])],
      [
        'hbv at birth',
        checks(true, pairsOf(['hbv1_date', 'hbv4_date'], ['hbv1_date', 'hbv3_date'])),
      ],
      ['rota', checks(false, pairsOf(['rv21_date', 'rv22_date'], ['rv31_date', 'rv32_date']))],
    ]);
  });

  it('puts the first inactivated JE dose before the second, though both are due at 1 year', async () => {
    const [suggestion] = await suggestionsFor([rule('je', ['j11_date'], ['je1_date', 'je2_date'])]);
    const pairs = [{ field: 'je1_date', other_field: 'je2_date' }];
    expect(suggestion!.date_checks).toMatchObject({ same_day_pairs: pairs, ordered_pairs: pairs });
  });

  it('suggests the Target Ages and Vaccine Date Checks that the default rules start with', async () => {
    const tab = await admin();
    await tab.post('/api/vaccine-rules/2570/defaults', { replace: false });
    const rules = await yearOf(2570);

    for (const ageGroup of AGE_GROUPS) {
      const ofGroup = rules.filter((stored) => stored.age_group === ageGroup);
      const suggestions = await suggestionsFor(ofGroup, tab);
      expect(suggestions).toEqual(
        ofGroup.map(({ rule_id, target_age_months, date_checks }) => ({
          rule_id,
          target_age_months,
          date_checks,
        })),
      );
    }
  });

  it('depends on the rules it is sent alone, and changes no rule, record or Audit Log', async () => {
    const tab = await admin();
    const draft = [rule('rule-A', ['dtp1_date']), rule('rule-B', ['dtp2_date'])];
    const before = await suggestionsFor(draft, tab);

    // Dates that contradict the suggestions, and a stored rule of the same id with other settings
    await givenRule();
    await givenRecord({ fields: '{"dtp1_date":"2026-08-01","dtp2_date":"2026-08-01"}' });
    const stored = async () => [await yearOf(2569), (await answerTo(tab)).records];
    const storedBefore = await stored();

    expect(await suggestionsFor(draft, tab)).toEqual(before);
    expect(await stored()).toEqual(storedBefore);
    expect(await eventsSeenBy(tab)).toEqual([]);
  });

  it.each([
    ['rules that are no list', { rules: 'all' }],
    ['a rule without columns', { rules: [{ rule_id: 'draft' }] }],
    ['a body that is no JSON', 'not json'],
  ])('refuses %s', async (_what, body) => {
    const response = await ask(await admin(), body);
    expect(response.status).toBe(400);
    expect(await codeOf(response)).toBe('INVALID_VACCINE_RULES_REQUEST');
  });

  it('answers only administrators', async () => {
    const body = { rules: [rule('draft', ['bcg_date'])] };
    expect((await ask(browser(), body)).status).toBe(401);
    expect((await ask(await signedInAs({ role: 'user' }), body)).status).toBe(403);
    const superadmin = await signedInAs({
      id: 'U-2',
      google_id: 'synthetic-sub-2',
      email: 'chief@example.test',
      role: 'superadmin',
    });
    expect((await ask(superadmin, body)).status).toBe(200);
  });
});
