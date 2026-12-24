/** Issue #244 — saving the Vaccine Rules of a Fiscal Year and Age Group over HTTP. All data is synthetic. */
import { apiErrorSchema } from '@shared/apiError';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type Browser, browser, signedInAs } from './test/signIn';
import {
  admin,
  AGE_GROUPS,
  eventsSeenBy,
  givenRule,
  resetRules,
  rulesOf,
  yearOf,
} from './test/vaccineRules';

/** A field that is `undefined` is not sent: JSON leaves it out. */
const save = (tab: Browser, rules: unknown, deleted_rule_ids: unknown = [], scope = '2569/1yr') =>
  tab.put(`/api/vaccine-rules/${scope}`, { rules, deleted_rule_ids });

/** A rule as the page sends one that staff just added. */
const newRule = (overrides: Record<string, unknown> = {}) => ({
  rule_id: '4f1c2d3e-0000-4000-8000-000000000001',
  view_type: 1,
  vaccine_group: 'MMR',
  display_name: 'MMR เข็ม 1',
  hdc_code: '073',
  required_fields: ['mmr1_date'],
  logic_type: 'ALL',
  branch_alt_fields: [],
  is_required_for_v2: true,
  is_active: true,
  target_age_months: 9,
  note: '',
  date_checks: { before_birth: true, allow_on_birth: false, same_day_pairs: [], ordered_pairs: [] },
  born_on_or_after: '',
  born_before: '',
  ...overrides,
});

/** Sends a save that must be refused, and returns the refusal once it is clear that nothing changed. */
const refusalOf = async (rules: unknown, deleted?: unknown, scope?: string) => {
  const everything = () => Promise.all([yearOf(2569), yearOf(2568)]);
  const before = await everything();
  const tab = await admin();
  const response = await save(tab, rules, deleted, scope);
  expect(await everything()).toEqual(before);
  expect(await eventsSeenBy(tab)).toEqual([]);
  const { error } = apiErrorSchema.parse(await response.json());
  return { status: response.status, ...error };
};

beforeEach(async () => {
  await resetRules();
  await givenRule({ rule_id: 'rota', display_name: 'Rota เข็ม 1', metric_key: 'rota-lineage' });
  await givenRule({
    rule_id: 'bcg',
    vaccine_group: 'BCG',
    display_name: 'BCG',
    required_fields: '["bcg_date"]',
    logic_type: 'ALL',
    branch_alt_fields: '[]',
    metric_key: 'bcg-lineage',
    born_on_or_after: null,
  });
  await givenRule({ rule_id: 'old-opv', display_name: 'OPV เข็ม 1 (สูตรเดิม)' });
  await givenRule({ rule_id: 'other-age', age_group: '2yr' });
  await givenRule({ rule_id: 'other-year', fiscal_year: 2568 });
});

describe('PUT /api/vaccine-rules/:fiscalYear/:ageGroup', () => {
  it('edits, adds and deletes rules in one save, and touches no other Fiscal Year or Age Group', async () => {
    const [rota, bcg] = await rulesOf(2569, '1yr');
    const others = [await rulesOf(2569, '2yr'), await yearOf(2568)];
    const tab = await admin();

    const response = await save(
      tab,
      [{ ...rota, note: 'แก้หมายเหตุ', hdc_code: '073' }, bcg, newRule()],
      ['old-opv'],
    );

    expect(response.status).toBe(204);
    expect(await rulesOf(2569, '1yr')).toEqual([
      { ...rota, note: 'แก้หมายเหตุ', hdc_code: '073' },
      bcg,
      // A new rule starts a metric of its own (Decision E)
      { ...newRule(), fiscal_year: 2569, age_group: '1yr', metric_key: newRule().rule_id },
    ]);
    expect([await rulesOf(2569, '2yr'), await yearOf(2568)]).toEqual(others);
    expect(await eventsSeenBy(tab)).toEqual([
      {
        email: 'boss@example.test',
        action: 'batch_save_rules',
        details:
          'Batch saved 3 rules for fiscal_year=2569, age_group=1yr; ' +
          `added=[{"rule_id":"${newRule().rule_id}","display_name":"MMR เข็ม 1"}]; ` +
          'edited=[{"rule_id":"rota","display_name":"Rota เข็ม 1","changes":' +
          '{"hdc_code":["010","073"],"note":["หมายเหตุจำลอง","แก้หมายเหตุ"]}}]; ' +
          'deleted=[{"rule_id":"old-opv","display_name":"OPV เข็ม 1 (สูตรเดิม)"}]',
      },
    ]);
  });
});

describe('which rules a save must name', () => {
  const kept = async (...ids: string[]) =>
    (await rulesOf(2569, '1yr')).filter((rule) => ids.includes(rule.rule_id));

  it('refuses a request that leaves out a stored rule without deleting it', async () => {
    const refusal = await refusalOf(await kept('rota', 'bcg'));
    expect(refusal).toMatchObject({ status: 409, code: 'RULES_CHANGED' });
    expect(refusal.message).toContain('old-opv');
  });

  it.each(['no-such-rule', 'other-age', 'other-year'])(
    'refuses to delete %s, which is no rule of that Fiscal Year and Age Group',
    async (id) => {
      const refusal = await refusalOf(await rulesOf(2569, '1yr'), [id]);
      expect(refusal).toMatchObject({ status: 409, code: 'RULES_CHANGED' });
      expect(refusal.message).toContain(id);
    },
  );

  it('refuses to save and delete one rule', async () => {
    const refusal = await refusalOf(await rulesOf(2569, '1yr'), ['bcg']);
    expect(refusal).toMatchObject({ status: 400, code: 'INVALID_VACCINE_RULES_REQUEST' });
    expect(refusal.message).toContain('bcg');
  });

  it('refuses the same rule twice', async () => {
    const rules = await rulesOf(2569, '1yr');
    const refusal = await refusalOf([...rules, { ...rules[0], display_name: 'ชื่ออื่น' }]);
    expect(refusal.status).toBe(400);
    expect(refusal.message).toContain('rota');
  });

  it('refuses to leave an Age Group without rules', async () => {
    const refusal = await refusalOf([], ['rota', 'bcg', 'old-opv']);
    expect(refusal.status).toBe(400);
    expect(refusal.message).toContain('no rules');
  });

  it.each([['old-opv'], [[42]], [[null]], [['']], [{}]])(
    'refuses %j as the list of deleted rules',
    async (deleted) => {
      const refusal = await refusalOf(await kept('rota', 'bcg'), deleted);
      expect(refusal.status).toBe(400);
      expect(refusal.message).toContain('deleted_rule_ids');
    },
  );

  it.each([[undefined], ['rules'], [{}]])('refuses %j as the rules', async (rules) => {
    expect((await refusalOf(rules)).status).toBe(400);
  });

  it('refuses a new rule with the rule_id of a rule stored elsewhere', async () => {
    const refusal = await refusalOf([
      ...(await rulesOf(2569, '1yr')),
      newRule({ rule_id: 'other-year' }),
    ]);
    expect(refusal.status).toBe(400);
    expect(refusal.message).toContain('other-year');
  });

  it.each(['2026/1yr', '2569/4yr'])('refuses to save %s', async (scope) => {
    expect((await refusalOf([newRule()], [], scope)).status).toBe(400);
  });

  it('saves a request that deletes nothing and does not say so', async () => {
    const rules = await rulesOf(2569, '1yr');
    const tab = await admin();
    expect((await tab.put('/api/vaccine-rules/2569/1yr', { rules })).status).toBe(204);
    expect(await rulesOf(2569, '1yr')).toEqual(rules);
  });
});

describe('what a saved Vaccine Rule must be', () => {
  it.each([
    ['display_name', { display_name: '   ' }],
    ['display_name', { display_name: undefined }],
    ['vaccine_group', { vaccine_group: '' }],
    ['view_type', { view_type: 3 }],
    ['view_type', { view_type: '1' }],
    ['logic_type', { logic_type: 'SOME' }],
    ['required_fields', { required_fields: [] }],
    ['required_fields', { required_fields: 'mmr1_date' }],
    ['required_fields', { required_fields: ['MMR1_date'] }],
    ['required_fields', { required_fields: ['mmr1'] }],
    ['required_fields', { required_fields: ['=mmr1_date'] }],
    ['branch_alt_fields', { logic_type: 'BRANCH', branch_alt_fields: [] }],
    ['branch_alt_fields', { logic_type: 'BRANCH', branch_alt_fields: ['mmr 2_date'] }],
    ['target_age_months', { target_age_months: -1 }],
    ['target_age_months', { target_age_months: 2.5 }],
    ['target_age_months', { target_age_months: '9' }],
    ['hdc_code', { hdc_code: 73 }],
  ])('refuses a wrong %s: %j', async (field, overrides) => {
    const refusal = await refusalOf([...(await rulesOf(2569, '1yr')), newRule(overrides)]);
    expect(refusal).toMatchObject({ status: 400, code: 'INVALID_VACCINE_RULES_REQUEST' });
    expect(refusal.message).toContain(newRule().rule_id);
    expect(refusal.message).toContain(field);
  });

  it.each([[undefined], [''], ['  '], [7]])('refuses %j as a rule_id', async (rule_id) => {
    const refusal = await refusalOf([...(await rulesOf(2569, '1yr')), newRule({ rule_id })]);
    expect(refusal.status).toBe(400);
    expect(refusal.message).toContain('rule_id');
  });

  it.each([
    [undefined, undefined],
    [null, undefined],
    ['', undefined],
    [0, 0],
  ])('takes %j as a Target Age and answers %j', async (target_age_months, answered) => {
    const tab = await admin();
    const rules = [...(await rulesOf(2569, '1yr')), newRule({ target_age_months })];
    expect((await save(tab, rules)).status).toBe(204);
    expect((await rulesOf(2569, '1yr')).at(-1)?.target_age_months).toBe(answered);
  });

  it('refuses a second active rule of one name in a view, where it would be counted twice (Issue #80)', async () => {
    const twin = newRule({ display_name: ' Rota เข็ม 1 ' });
    const refusal = await refusalOf([...(await rulesOf(2569, '1yr')), twin]);
    expect(refusal.status).toBe(400);
    expect(refusal.message).toContain(newRule().rule_id);
    expect(refusal.message).toContain('Rota เข็ม 1');
  });

  it.each([
    ['is inactive', { is_active: false }],
    ['is of the other view', { view_type: 2 }],
  ])('takes a rule of the same name that %s', async (_what, overrides) => {
    const twin = newRule({ display_name: 'Rota เข็ม 1', ...overrides });
    expect((await save(await admin(), [...(await rulesOf(2569, '1yr')), twin])).status).toBe(204);
  });

  it('lets two rules swap their names', async () => {
    const [rota, bcg, opv] = await rulesOf(2569, '1yr');
    const swapped = [
      { ...rota, display_name: bcg!.display_name },
      { ...bcg, display_name: rota!.display_name },
      opv,
    ];
    expect((await save(await admin(), swapped)).status).toBe(204);
    expect(await rulesOf(2569, '1yr')).toEqual(swapped);
  });

  it('refuses every save while a stored rule is malformed, until that rule is deleted', async () => {
    // The database does not check column names, so a migrated rule may be like this
    await givenRule({ rule_id: 'broken', display_name: 'กฎเสีย', required_fields: '["mmr1"]' });
    const rules = await rulesOf(2569, '1yr');
    expect((await refusalOf(rules)).message).toContain('broken');

    const others = rules.filter((rule) => rule.rule_id !== 'broken');
    const tab = await signedInAs({ id: 'U-2', google_id: 'synthetic-sub-2', role: 'admin' });
    expect((await save(tab, others, ['broken'])).status).toBe(204);
    expect(await rulesOf(2569, '1yr')).toEqual(others);
  });

  it('takes back every default rule set unchanged', async () => {
    const tab = await admin();
    await tab.post('/api/vaccine-rules/2570/defaults', { replace: false });
    for (const ageGroup of AGE_GROUPS) {
      const rules = await rulesOf(2570, ageGroup);
      expect((await save(tab, rules, [], `2570/${ageGroup}`)).status).toBe(204);
      expect(await rulesOf(2570, ageGroup)).toEqual(rules);
    }
  });
});

describe('the metric identity of a saved rule (Decision E)', () => {
  it('survives an edit, also when the request leaves it out', async () => {
    const rules = await rulesOf(2569, '1yr');
    const edited = rules.map((rule) => ({ ...rule, metric_key: undefined, note: 'แก้ไข' }));
    expect((await save(await admin(), edited)).status).toBe(204);
    expect(await rulesOf(2569, '1yr')).toEqual(rules.map((rule) => ({ ...rule, note: 'แก้ไข' })));
  });

  it('cannot be changed', async () => {
    const [rota, ...rest] = await rulesOf(2569, '1yr');
    const refusal = await refusalOf([{ ...rota, metric_key: 'bcg-lineage' }, ...rest]);
    expect(refusal.status).toBe(400);
    expect(refusal.message).toContain('rota');
    expect(refusal.message).toContain('metric_key');
  });

  it.each([
    ['another metric', 'rota-lineage'],
    // A stale page sends a rule back that somebody else deleted; its metric ended there (CONTEXT.md §19)
    ['its own, as a rule that was stored before does', newRule().rule_id],
  ])('cannot be brought along by a rule that is not stored: %s', async (_what, metric_key) => {
    const refusal = await refusalOf([...(await rulesOf(2569, '1yr')), newRule({ metric_key })]);
    expect(refusal).toMatchObject({ status: 409, code: 'RULES_CHANGED' });
    expect(refusal.message).toContain(newRule().rule_id);
  });
});

describe('the Birth Window of a saved rule (ADR-0008)', () => {
  it.each([
    [{ born_on_or_after: 'next year' }],
    [{ born_before: '2023-02-30' }],
    [{ born_before: '01/05/2566' }],
    [{ born_on_or_after: '2023-05-01', born_before: '2023-05-01' }],
    [{ born_on_or_after: '2023-06-01', born_before: '2023-05-01' }],
    [{ born_on_or_after: 20230501 }],
  ])('cannot be %j, and then no other rule is saved either', async (window) => {
    const [rota, ...rest] = await rulesOf(2569, '1yr');
    const refusal = await refusalOf([{ ...rota, note: 'แก้ไข' }, ...rest, newRule(window)]);
    expect(refusal.status).toBe(400);
    expect(refusal.message).toContain(newRule().rule_id);
    expect(refusal.message).toContain('Birth Window');
  });

  it('is checked as it would be stored, with the side the request leaves out', async () => {
    // `rota` is stored with born_on_or_after 2023-05-01
    const [rota, ...rest] = await rulesOf(2569, '1yr');
    const edited = { ...rota, born_on_or_after: undefined, born_before: '2023-04-01' };
    const refusal = await refusalOf([edited, ...rest]);
    expect(refusal.message).toContain('Birth Window');
  });

  it('keeps a side that is left out and clears one that is empty', async () => {
    const tab = await admin();
    const windowOf = async () => {
      const [rule] = await rulesOf(2569, '1yr');
      return [rule?.born_on_or_after, rule?.born_before];
    };
    const [rota, ...rest] = await rulesOf(2569, '1yr');

    await save(tab, [{ ...rota, born_on_or_after: undefined, born_before: '2024-01-01' }, ...rest]);
    expect(await windowOf()).toEqual(['2023-05-01', '2024-01-01']);

    await save(tab, [{ ...rota, born_on_or_after: '', born_before: null }, ...rest]);
    expect(await windowOf()).toEqual(['', '']);
  });
});

describe('the Vaccine Date Checks of a saved rule', () => {
  const checks = (overrides: Record<string, unknown>) => ({
    date_checks: { ...newRule().date_checks, ...overrides },
  });
  const pair = (field: string, other_field: string) => ({ field, other_field });

  it.each([
    ['a pair of one column', { same_day_pairs: [pair('mmr1_date', 'mmr1_date')] }],
    ['a column nobody knows', { same_day_pairs: [pair('mmr1_date', 'unknown_date')] }],
    ['a pair of other rules only', { ordered_pairs: [pair('bcg_date', 'rv21_date')] }],
    [
      'a same-day pair twice, whichever way round',
      { same_day_pairs: [pair('mmr1_date', 'mmr2_date'), pair('mmr2_date', 'mmr1_date')] },
    ],
    [
      'an ordered pair twice',
      { ordered_pairs: [pair('mmr1_date', 'mmr2_date'), pair('mmr1_date', 'mmr2_date')] },
    ],
    ['more than 500 pairs', { ordered_pairs: Array(501).fill(pair('mmr1_date', 'mmr2_date')) }],
    ['a pair that is no pair', { ordered_pairs: ['mmr1_date'] }],
    ['pairs that are no list', { ordered_pairs: null }],
    ['a setting that is not true or false', { before_birth: 'yes' }],
  ])('cannot have %s', async (_what, overrides) => {
    const rule = newRule(checks(overrides));
    const refusal = await refusalOf([...(await rulesOf(2569, '1yr')), rule]);
    expect(refusal.status).toBe(400);
    expect(refusal.message).toContain(newRule().rule_id);
    expect(refusal.message).toContain('date_checks');
  });

  it('cannot be null', async () => {
    const rule = newRule({ date_checks: null });
    expect((await refusalOf([...(await rulesOf(2569, '1yr')), rule])).message).toContain(
      'date_checks',
    );
  });

  it('may pair a column of the rule with any default column or column of another rule', async () => {
    const rule = newRule(
      checks({
        same_day_pairs: [pair('mmr1_date', 'dtp1_date'), pair('newvac_date', 'mmr1_date')],
        // Both ways round are two different orders
        ordered_pairs: [pair('mmr1_date', 'mmr2_date'), pair('mmr2_date', 'mmr1_date')],
      }),
    );
    const other = newRule({
      rule_id: 'new-vaccine',
      display_name: 'วัคซีนใหม่',
      required_fields: ['newvac_date'],
    });
    const rules = [...(await rulesOf(2569, '1yr')), rule, other];
    expect((await save(await admin(), rules)).status).toBe(204);
    expect((await rulesOf(2569, '1yr'))[3]?.date_checks).toEqual(rule.date_checks);
  });

  it('stay as they are when the request leaves them out, and empty lists stay empty', async () => {
    const rules = await rulesOf(2569, '1yr');
    const off = {
      before_birth: false,
      allow_on_birth: true,
      same_day_pairs: [],
      ordered_pairs: [],
    };
    const tab = await admin();
    await save(tab, [{ ...rules[0], date_checks: off }, ...rules.slice(1)]);
    await save(
      tab,
      rules.map((rule) => ({ ...rule, date_checks: undefined })),
    );
    expect((await rulesOf(2569, '1yr')).map((rule) => rule.date_checks)).toEqual([
      off,
      rules[1]?.date_checks,
      rules[2]?.date_checks,
    ]);
  });

  it('are not made up for a rule that has none', async () => {
    const tab = await admin();
    await save(tab, [...(await rulesOf(2569, '1yr')), newRule({ date_checks: undefined })]);
    expect((await rulesOf(2569, '1yr')).at(-1)).not.toHaveProperty('date_checks');
  });
});

describe('what the Audit Log says about edited rules (Issue #277)', () => {
  /** What the event of the only save lists as edited. */
  const editedIn = async (tab: Browser) => {
    const [event, ...others] = await eventsSeenBy(tab);
    expect(others).toEqual([]);
    const [, edited] = /; added=\[\]; edited=(.*); deleted=\[\]$/.exec(event!.details)!;
    return JSON.parse(edited!);
  };

  const checks = {
    before_birth: true,
    allow_on_birth: false,
    same_day_pairs: [],
    ordered_pairs: [],
  };
  const paired = {
    ...checks,
    ordered_pairs: [{ field: 'rv21_date', other_field: 'rv22_date' }],
  };

  it.each([
    ['view_type', 1, 2],
    ['vaccine_group', 'Rota', 'RV'],
    ['display_name', 'Rota เข็ม 1', 'Rota 1'],
    ['hdc_code', '010', '073'],
    ['required_fields', ['rv21_date'], ['rv21_date', 'rv22_date']],
    ['logic_type', 'BRANCH', 'ALL'],
    ['branch_alt_fields', ['rv31_date'], ['rv31_date', 'rv32_date']],
    ['is_required_for_v2', true, false],
    ['is_active', true, false],
    ['target_age_months', 2, 0],
    ['target_age_months', 2, null],
    ['note', 'หมายเหตุจำลอง', ''],
    ['date_checks', checks, paired],
    ['born_on_or_after', '2023-05-01', ''],
    ['born_before', '', '2024-05-01'],
  ])('names the rule with the old and the new %s: %j, %j', async (field, before, after) => {
    const [rota, ...rest] = await rulesOf(2569, '1yr');
    const tab = await admin();
    expect((await save(tab, [{ ...rota, [field]: after }, ...rest])).status).toBe(204);
    expect(await editedIn(tab)).toEqual([
      { rule_id: 'rota', display_name: 'Rota เข็ม 1', changes: { [field]: [before, after] } },
    ]);
  });

  it('shows null for what the rule did not have', async () => {
    await env.DB.prepare(
      `UPDATE vaccine_rules SET target_age_months = NULL, date_checks = NULL WHERE rule_id = 'rota'`,
    ).run();
    const [rota, ...rest] = await rulesOf(2569, '1yr');
    const tab = await admin();
    await save(tab, [{ ...rota, target_age_months: 4, date_checks: checks }, ...rest]);
    expect(await editedIn(tab)).toEqual([
      {
        rule_id: 'rota',
        display_name: 'Rota เข็ม 1',
        changes: { target_age_months: [null, 4], date_checks: [null, checks] },
      },
    ]);
  });

  it('lists nothing when nothing changed, whatever the stored rules lack or how they are written', async () => {
    await env.DB.prepare(
      `UPDATE vaccine_rules SET target_age_months = NULL, date_checks = NULL WHERE rule_id = 'bcg'`,
    ).run();
    await env.DB.prepare(`UPDATE vaccine_rules SET date_checks = ? WHERE rule_id = 'rota'`)
      .bind(
        '{"ordered_pairs":[{"other_field":"rv22_date","field":"rv21_date"}],' +
          '"same_day_pairs":[],"allow_on_birth":false,"before_birth":true}',
      )
      .run();
    const tab = await admin();
    expect((await save(tab, await rulesOf(2569, '1yr'))).status).toBe(204);
    expect(await editedIn(tab)).toEqual([]);
  });
});

it('keeps every stored rule when the database fails in the middle of a save', async () => {
  const rules = await rulesOf(2569, '1yr');
  const tab = await admin();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await env.DB.prepare(
    `CREATE TRIGGER synthetic_failure BEFORE INSERT ON vaccine_rules
     WHEN NEW.rule_id = 'bcg' BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END`,
  ).run();
  try {
    const response = await save(tab, [...rules.slice(0, 2), newRule()], ['old-opv']);
    expect(response.status).toBe(500);
  } finally {
    await env.DB.prepare('DROP TRIGGER synthetic_failure').run();
    vi.restoreAllMocks();
  }
  expect(await rulesOf(2569, '1yr')).toEqual(rules);
  expect(await eventsSeenBy(tab)).toEqual([]);
});

describe('two saves at the same moment', () => {
  it('store one of them whole and refuse the other, which knew nothing of it', async () => {
    const rules = await rulesOf(2569, '1yr');
    const tab = await admin();
    const added = ['A', 'B'].map((rule_id) => newRule({ rule_id, display_name: rule_id }));

    const answers = await Promise.all(added.map((rule) => save(tab, [...rules, rule])));

    expect(answers.map(({ status }) => status).sort()).toEqual([204, 409]);
    const winner = added[answers.findIndex(({ status }) => status === 204)]!;
    expect((await rulesOf(2569, '1yr')).map((rule) => rule.rule_id)).toEqual([
      ...rules.map((rule) => rule.rule_id),
      winner.rule_id,
    ]);
    expect(await eventsSeenBy(tab)).toHaveLength(1);
  });

  it('a save and a restore of the defaults never mix their rules', async () => {
    const rules = await rulesOf(2569, '1yr');
    const tab = await admin();
    await Promise.all([
      save(tab, [...rules, newRule()]),
      tab.post('/api/vaccine-rules/2569/defaults', { replace: true }),
    ]);
    const ids = (await yearOf(2569)).map((rule) => rule.rule_id);
    expect(ids).toHaveLength(117);
    expect(ids).not.toContain('rota');
    expect(ids).not.toContain(newRule().rule_id);
  });
});

it('nobody but an administrator may save Vaccine Rules', async () => {
  const rules = await rulesOf(2569, '1yr');
  const edited = rules.map((rule) => ({ ...rule, note: 'แก้ไข' }));
  const boss = await admin();
  const staff = await signedInAs({ id: 'U-2', google_id: 'synthetic-sub-2', role: 'user' });
  const chief = await signedInAs({ id: 'U-3', google_id: 'synthetic-sub-3', role: 'superadmin' });

  expect((await save(staff, edited)).status).toBe(403);
  expect((await save(browser(), edited)).status).toBe(401);
  const elsewhere = 'https://other.example.test';
  expect((await boss.put('/api/vaccine-rules/2569/1yr', { rules: edited }, elsewhere)).status).toBe(
    403,
  );
  expect(await rulesOf(2569, '1yr')).toEqual(rules);
  expect(await eventsSeenBy(boss)).toEqual([]);

  expect((await save(chief, edited)).status).toBe(204);
});
