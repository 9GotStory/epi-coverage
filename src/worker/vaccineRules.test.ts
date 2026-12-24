/** Issue #243 — reading, seeding and cloning Vaccine Rules over HTTP. All data is synthetic. */
import { apiErrorSchema } from '@shared/apiError';
import { auditLogAnswerSchema } from '@shared/auditLog';
import {
  ruleAgeGroupSchema,
  type StoredVaccineRule,
  vaccineRulesAnswerSchema,
} from '@shared/vaccineRules';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetAccounts } from './test/accounts';
import { type Browser, browser, signedInAs } from './test/signIn';

const storedRule = {
  rule_id: 'rule-A',
  fiscal_year: 2569,
  age_group: '1yr',
  view_type: 1,
  vaccine_group: 'Rota',
  display_name: 'Rota เข็ม 1',
  hdc_code: '010',
  required_fields: '["rv21_date"]',
  logic_type: 'BRANCH',
  branch_alt_fields: '["rv31_date"]',
  is_required_for_v2: 1,
  is_active: 1,
  target_age_months: 2 as number | null,
  note: 'หมายเหตุจำลอง',
  metric_key: 'lineage-A',
  date_checks:
    '{"before_birth":true,"allow_on_birth":false,"same_day_pairs":[],"ordered_pairs":[]}' as
      string | null,
  born_on_or_after: '2023-05-01' as string | null,
  born_before: null as string | null,
  updated_at: '2026-01-01T00:00:00.000Z',
  updated_by: 'boss@example.test',
};

/** Saving a rule has no API yet (Issue #244), so a rule that staff edited is written straight to D1. */
const givenRule = (overrides: Partial<Record<keyof typeof storedRule, unknown>> = {}) => {
  const rule = { ...storedRule, ...overrides };
  return env.DB.prepare(
    `INSERT INTO vaccine_rules (${Object.keys(rule).join(', ')})
     VALUES (${Object.keys(rule).fill('?').join(', ')})`,
  )
    .bind(...Object.values(rule))
    .run();
};

const rulesOf = async (fiscalYear: number, ageGroup: string, tab: Browser = browser()) => {
  const response = await tab.get(`/api/vaccine-rules/${fiscalYear}/${ageGroup}`);
  expect(response.status).toBe(200);
  return vaccineRulesAnswerSchema.parse(await response.json()).rules;
};

const AGE_GROUPS = ruleAgeGroupSchema.options;

/** Every rule of a Fiscal Year. */
const yearOf = async (fiscalYear: number) =>
  (await Promise.all(AGE_GROUPS.map((ageGroup) => rulesOf(fiscalYear, ageGroup)))).flat();

/** The Audit Log as an administrator reads it, oldest first. */
const eventsSeenBy = async (tab: Browser) =>
  auditLogAnswerSchema
    .parse(await (await tab.get('/api/audit-log')).json())
    .events.map(({ email, action, details }) => ({ email, action, details }))
    .reverse();

const codeOf = async (response: Response) => apiErrorSchema.parse(await response.json()).error.code;

const admin = () => signedInAs({ role: 'admin', email: 'boss@example.test' });
const seed = (tab: Browser, fiscalYear: number | string, body: unknown = { replace: false }) =>
  tab.post(`/api/vaccine-rules/${fiscalYear}/defaults`, body);
const clone = (tab: Browser, from: unknown, to: number | string) =>
  tab.post(`/api/vaccine-rules/${to}/clone`, { from });

beforeEach(async () => {
  await resetAccounts();
  await env.DB.prepare('DELETE FROM vaccine_rules').run();
});

describe('GET /api/vaccine-rules/:fiscalYear/:ageGroup', () => {
  it('answers every setting of a rule to a visitor who is not signed in, but not who changed it', async () => {
    await givenRule();

    const response = await browser().get('/api/vaccine-rules/2569/1yr');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      rules: [
        {
          rule_id: 'rule-A',
          fiscal_year: 2569,
          age_group: '1yr',
          view_type: 1,
          vaccine_group: 'Rota',
          display_name: 'Rota เข็ม 1',
          hdc_code: '010',
          required_fields: ['rv21_date'],
          logic_type: 'BRANCH',
          branch_alt_fields: ['rv31_date'],
          is_required_for_v2: true,
          is_active: true,
          target_age_months: 2,
          note: 'หมายเหตุจำลอง',
          metric_key: 'lineage-A',
          date_checks: {
            before_birth: true,
            allow_on_birth: false,
            same_day_pairs: [],
            ordered_pairs: [],
          },
          born_on_or_after: '2023-05-01',
          born_before: '',
        },
      ],
    });
  });

  it('answers only the rules of that Fiscal Year and Age Group, inactive ones too, in stored order', async () => {
    await givenRule({ rule_id: 'z-first' });
    await givenRule({ rule_id: 'other-year', fiscal_year: 2568 });
    await givenRule({ rule_id: 'other-age', age_group: '2yr' });
    await givenRule({ rule_id: 'a-second', is_active: 0 });

    const rules = await rulesOf(2569, '1yr');

    expect(rules.map((rule) => [rule.rule_id, rule.is_active])).toEqual([
      ['z-first', true],
      ['a-second', false],
    ]);
  });

  it('leaves out a Target Age and Vaccine Date Checks that nobody set, so that none is made up', async () => {
    await givenRule({ target_age_months: null, date_checks: null });
    const [rule] = await rulesOf(2569, '1yr');
    expect(rule).not.toHaveProperty('target_age_months');
    expect(rule).not.toHaveProperty('date_checks');
  });

  it('answers no rules for a year that has none', async () => {
    expect(await rulesOf(2569, '1yr')).toEqual([]);
  });

  it.each(['2026/1yr', '25690/1yr', 'abcd/1yr', '2569/4yr'])('refuses %s', async (scope) => {
    expect((await browser().get(`/api/vaccine-rules/${scope}`)).status).toBe(400);
  });
});

describe('what can be stored as a Vaccine Rule', () => {
  it.each([
    ['no metric identity', { metric_key: '' }],
    ['a Fiscal Year of the Gregorian calendar', { fiscal_year: 2026 }],
    ['an unknown Age Group', { age_group: '4yr' }],
    ['a view that does not exist', { view_type: 3 }],
    ['no Required Field', { required_fields: '[]' }],
    ['Required Fields that are no list', { required_fields: 'rv21_date' }],
    ['a BRANCH rule without an Alternative Branch', { branch_alt_fields: '[]' }],
    ['an unknown logic', { logic_type: 'SOME' }],
    ['a negative Target Age', { target_age_months: -1 }],
    ['a Birth Window side that is no calendar date', { born_on_or_after: '2023-02-30' }],
    ['a Birth Window side that is no date', { born_before: 'พ.ค. 2566' }],
    ['a Birth Window that contains no day', { born_before: '2023-05-01' }],
  ])('not %s', async (_what, overrides) => {
    await expect(givenRule(overrides)).rejects.toThrow();
  });

  it('not a second active rule of the same name in a view, where it would be counted twice (Issue #80)', async () => {
    await givenRule();
    await expect(givenRule({ rule_id: 'B', display_name: ' Rota เข็ม 1 ' })).rejects.toThrow();

    await givenRule({ rule_id: 'C', is_active: 0 });
    await givenRule({ rule_id: 'D', view_type: 2 });
    expect((await rulesOf(2569, '1yr')).map((rule) => rule.rule_id)).toEqual(['rule-A', 'C', 'D']);
  });
});

describe('POST /api/vaccine-rules/:fiscalYear/defaults', () => {
  it.each(['admin', 'superadmin'])('lets an %s seed a year that has no rules', async (role) => {
    await givenRule({ rule_id: 'other-year', fiscal_year: 2569 });
    const tab = await signedInAs({ role, email: 'boss@example.test' });

    expect((await seed(tab, 2570)).status).toBe(204);

    expect((await rulesOf(2570, '1yr')).length).toBeGreaterThan(0);
    expect(await yearOf(2570)).toHaveLength(117);
    expect((await yearOf(2569)).map((rule) => rule.rule_id)).toEqual(['other-year']);
    expect(await eventsSeenBy(tab)).toEqual([
      {
        email: 'boss@example.test',
        action: 'seed_vaccine_rules',
        details: 'Seeded 117 vaccine rules for fiscal_year=2570',
      },
    ]);
  });

  it('refuses a year that has rules and leaves them as they are', async () => {
    await givenRule({ fiscal_year: 2570 });
    const before = await yearOf(2570);
    const tab = await admin();

    const response = await seed(tab, 2570);

    expect(response.status).toBe(409);
    expect(await codeOf(response)).toBe('RULES_EXIST');
    expect(await yearOf(2570)).toEqual(before);
    expect(await eventsSeenBy(tab)).toEqual([]);
  });

  it('seeds a year once when two administrators ask at the same moment', async () => {
    const tab = await admin();

    const statuses = (await Promise.all([seed(tab, 2570), seed(tab, 2570)])).map((r) => r.status);

    expect(statuses.sort()).toEqual([204, 409]);
    expect(await yearOf(2570)).toHaveLength(117);
    expect(await eventsSeenBy(tab)).toHaveLength(1);
  });

  it('replaces every rule of the year, and of no other year, when it is told to', async () => {
    await givenRule({ rule_id: 'edited', fiscal_year: 2570 });
    await givenRule({ rule_id: 'other-year', fiscal_year: 2569 });
    const tab = await admin();

    expect((await seed(tab, 2570, { replace: true })).status).toBe(204);

    const rules = await yearOf(2570);
    expect(rules).toHaveLength(117);
    expect(rules.map((rule) => rule.rule_id)).not.toContain('edited');
    expect((await yearOf(2569)).map((rule) => rule.rule_id)).toEqual(['other-year']);
    expect(await eventsSeenBy(tab)).toHaveLength(1);
  });

  it.each([
    ['a year of the Gregorian calendar', 2026, { replace: false }],
    ['a year that is no number', 'abcd', { replace: false }],
    ['a request that does not say whether to replace', 2570, {}],
    ['a body that is no JSON', 2570, 'not json'],
  ])('refuses %s and writes nothing', async (_what, fiscalYear, body) => {
    const tab = await admin();
    expect((await seed(tab, fiscalYear, body)).status).toBe(400);
    expect(await yearOf(2570)).toEqual([]);
    expect(await eventsSeenBy(tab)).toEqual([]);
  });
});

describe('the default rules', () => {
  let rules: StoredVaccineRule[];
  beforeEach(async () => {
    await seed(await admin(), 2570);
    rules = await yearOf(2570);
  });

  const fieldsOf = (rule: StoredVaccineRule) => [
    ...rule.required_fields,
    ...rule.branch_alt_fields,
  ];
  const inView = (ageGroup: string, view: number) =>
    rules.filter((rule) => rule.age_group === ageGroup && rule.view_type === view);

  it('3yr View 2 has JE/LAJE as one LAJE-only rule of both doses (Issue #127)', () => {
    const je = inView('3yr', 2).filter((rule) =>
      fieldsOf(rule).some((field) => /^(j1|je)\d_date$/.test(field)),
    );
    expect(je).toEqual([
      expect.objectContaining({
        display_name: 'LAJE 2 เข็ม',
        logic_type: 'ALL',
        required_fields: ['j11_date', 'j12_date'],
        branch_alt_fields: [],
        hdc_code: 'J11/J12',
        target_age_months: 30,
      }),
    ]);
  });

  it.each([
    ['3yr', 1],
    ['5yr', 2],
  ])('%s View %i has LAJE dose 2 as a rule of its own (Issue #127)', (ageGroup, view) => {
    expect(inView(ageGroup, view).filter((rule) => fieldsOf(rule).includes('j12_date'))).toEqual([
      expect.objectContaining({
        display_name: 'LAJE เข็ม 2',
        logic_type: 'ALL',
        required_fields: ['j12_date'],
        branch_alt_fields: [],
        hdc_code: 'J12',
        target_age_months: 30,
      }),
    ]);
  });

  it('no rule needs je3_date, which HDC files never contain (Issue #127)', () => {
    expect(rules.filter((rule) => fieldsOf(rule).includes('je3_date'))).toEqual([]);
  });

  it.each([
    ['2yr', 1],
    ['2yr', 2],
    ['5yr', 2],
  ])(
    '%s View %i accepts LAJE dose 1 or two inactivated JE doses, at 12 months',
    (ageGroup, view) => {
      expect(inView(ageGroup, view)).toContainEqual(
        expect.objectContaining({
          display_name: 'LAJE/JE 1 ปี',
          logic_type: 'BRANCH',
          required_fields: ['j11_date'],
          branch_alt_fields: ['je1_date', 'je2_date'],
          hdc_code: 'J11/051',
          target_age_months: 12,
        }),
      );
    },
  );

  it('HBV codes follow the HDC 2569 code table (Issue #109)', () => {
    const codes = rules
      .filter((rule) => rule.vaccine_group === 'HBV')
      .map((rule) => `${rule.required_fields.join()} ${rule.hdc_code}`);
    expect([...new Set(codes)].sort()).toEqual([
      'hbv1_date 041',
      'hbv2_date 042',
      'hbv3_date 043/093/D23/D53',
      'hbv4_date 092/D22/D52',
    ]);
    // Five sets of rules hold the four HBV doses: 1yr View 1, and View 2 of every Age Group
    expect(codes).toHaveLength(20);
  });

  it.each(AGE_GROUPS)('%s View 2 needs exactly the four HBV doses (Issue #74)', (ageGroup) => {
    const hbv = inView(ageGroup, 2).filter((rule) => rule.vaccine_group === 'HBV');
    expect(hbv.flatMap((rule) => rule.required_fields).sort()).toEqual([
      'hbv1_date',
      'hbv2_date',
      'hbv3_date',
      'hbv4_date',
    ]);
    expect(hbv.every((rule) => rule.is_required_for_v2)).toBe(true);
  });

  it.each([
    ['3yr', '2570'],
    ['5yr', '2572'],
  ])('%s has both Polio Regimens, split by Birth Window (Issues #121, #152)', (ageGroup, until) => {
    const polio = inView(ageGroup, 2).filter((rule) =>
      ['ipv1_date', 'ipv2_date', 'opv1_date', 'opv2_date'].includes(rule.required_fields[0]!),
    );
    expect(
      polio.map((rule) => [
        rule.display_name,
        rule.vaccine_group,
        rule.hdc_code,
        rule.required_fields.join(),
        rule.target_age_months,
        rule.born_on_or_after,
        rule.born_before,
      ]),
    ).toEqual([
      ['IPV เข็ม 1', 'IPV', 'I11', 'ipv1_date', 2, '2023-05-01', ''],
      ['IPV เข็ม 2', 'IPV', 'I12', 'ipv2_date', 4, '2023-05-01', ''],
      ['IPV 4 เดือน (สูตรเดิม)', 'IPV', 'I12/D32/D42/D52', 'ipv2_date', 4, '', '2023-05-01'],
      ['โปลิโอ เข็ม 1 (สูตรเดิม)', 'OPV', '', 'opv1_date', 2, '', '2023-05-01'],
      ['โปลิโอ เข็ม 2 (สูตรเดิม)', 'OPV', '', 'opv2_date', 4, '', '2023-05-01'],
    ]);
    expect(new Set(polio.map((rule) => rule.metric_key)).size).toBe(5);
    const oldRegimen = polio.filter((rule) => rule.born_before !== '');
    for (const { note } of oldRegimen) {
      expect(note).toContain('1 พ.ค. 2566');
      expect(note).toContain(`ตั้งแต่ปีงบ ${until}`);
    }
    expect(oldRegimen.map(({ note }) => note)).toEqual([
      expect.stringContaining('401'),
      expect.stringContaining('ชนิดใดก็ได้'),
      expect.stringContaining('ชนิดใดก็ได้'),
    ]);
  });

  it.each(['1yr', '2yr'])('%s has no rule of the Old Polio Regimen', (ageGroup) => {
    const ofGroup = rules.filter((rule) => rule.age_group === ageGroup);
    expect(ofGroup.filter((rule) => /^opv[12]_date$/.test(rule.required_fields[0]!))).toEqual([]);
    expect(ofGroup.every((rule) => !rule.born_on_or_after && !rule.born_before)).toBe(true);
  });

  it('date checks order the doses by age, not by column number (hbv4 at 4 months, hbv3 at 6)', () => {
    const dose4 = inView('1yr', 1).find((rule) => rule.required_fields[0] === 'hbv4_date')!;
    const pairs = [
      { field: 'hbv1_date', other_field: 'hbv4_date' },
      { field: 'hbv2_date', other_field: 'hbv4_date' },
      { field: 'hbv4_date', other_field: 'hbv3_date' },
    ];
    expect(dose4.date_checks).toEqual({
      before_birth: true,
      allow_on_birth: false,
      same_day_pairs: pairs,
      ordered_pairs: pairs,
    });
  });

  it('only a vaccine given at birth may be dated on the day of birth', () => {
    const atBirth = rules.filter((rule) => rule.date_checks?.allow_on_birth);
    expect([...new Set(atBirth.flatMap((rule) => rule.required_fields))].sort()).toEqual([
      'bcg_date',
      'hbv1_date',
    ]);
  });

  it('every rule starts a metric of its own, also when another year has one of the same name', async () => {
    await seed(await signedInAs({ id: 'U-2', google_id: 'synthetic-sub-2', role: 'admin' }), 2571);
    const both = [...rules, ...(await yearOf(2571))];
    expect(both).toHaveLength(234);
    expect(both.every((rule) => rule.metric_key === rule.rule_id)).toBe(true);
    expect(new Set(both.map((rule) => rule.metric_key)).size).toBe(234);
  });
});

describe('POST /api/vaccine-rules/:fiscalYear/clone', () => {
  /** What a clone must keep: everything but which rule it is and which year it is of. */
  const settings = (rule: StoredVaccineRule) => ({
    ...rule,
    rule_id: undefined,
    fiscal_year: undefined,
  });

  it('copies every setting of every Age Group in order, and leaves the source year as it was', async () => {
    await givenRule({ rule_id: 'z-first' });
    await givenRule({
      rule_id: 'a-second',
      is_active: 0,
      is_required_for_v2: 0,
      target_age_months: null,
      date_checks: null,
      born_on_or_after: null,
      born_before: '2023-05-01',
    });
    await givenRule({ rule_id: 'other-age', age_group: '5yr', view_type: 2 });
    await givenRule({ rule_id: 'other-year', fiscal_year: 2567 });
    const source = await yearOf(2569);
    const tab = await admin();

    expect((await clone(tab, 2569, 2570)).status).toBe(204);

    const copies = await yearOf(2570);
    expect(copies.map(settings)).toEqual(source.map(settings));
    expect(copies.every((rule) => rule.fiscal_year === 2570)).toBe(true);
    expect(await yearOf(2569)).toEqual(source);
    expect(await yearOf(2567)).toHaveLength(1);
    expect(await eventsSeenBy(tab)).toEqual([
      {
        email: 'boss@example.test',
        action: 'clone_vaccine_rules',
        details: 'Cloned 3 rules from year 2569 to 2570',
      },
    ]);
  });

  it('gives each copy a rule_id of its own and keeps the metric, also in a clone of a clone', async () => {
    await givenRule({ rule_id: 'A', metric_key: 'lineage-A' });
    const tab = await admin();

    await clone(tab, 2569, 2570);
    await clone(tab, 2570, 2571);

    const all = [...(await yearOf(2569)), ...(await yearOf(2570)), ...(await yearOf(2571))];
    expect(new Set(all.map((rule) => rule.rule_id)).size).toBe(3);
    expect(all.map((rule) => rule.metric_key)).toEqual(['lineage-A', 'lineage-A', 'lineage-A']);
  });

  it('keeps empty lists of Vaccine Date Checks: staff switched those checks off', async () => {
    await givenRule();
    await clone(await admin(), 2569, 2570);
    expect((await yearOf(2570))[0]?.date_checks).toMatchObject({
      same_day_pairs: [],
      ordered_pairs: [],
    });
  });

  it('refuses a year that has rules and changes neither year', async () => {
    await givenRule({ rule_id: 'source' });
    await givenRule({ rule_id: 'target', fiscal_year: 2570 });
    const before = [await yearOf(2569), await yearOf(2570)];
    const tab = await admin();

    const response = await clone(tab, 2569, 2570);

    expect(response.status).toBe(409);
    expect(await codeOf(response)).toBe('RULES_EXIST');
    expect([await yearOf(2569), await yearOf(2570)]).toEqual(before);
    expect(await eventsSeenBy(tab)).toEqual([]);
  });

  it('answers 404 when the source year has no rules', async () => {
    const tab = await admin();
    const response = await clone(tab, 2569, 2570);
    expect(response.status).toBe(404);
    expect(await codeOf(response)).toBe('NO_RULES_TO_CLONE');
    expect(await eventsSeenBy(tab)).toEqual([]);
  });

  it.each([
    ['the year itself', 2569, 2569],
    ['a source of the Gregorian calendar', 2026, 2570],
    ['a source that is text', '2569', 2570],
    ['no source', undefined, 2570],
    ['a target that is no Fiscal Year', 2569, 'abcd'],
  ])('refuses %s', async (_what, from, to) => {
    await givenRule();
    const tab = await admin();
    expect((await clone(tab, from, to)).status).toBe(400);
    expect(await yearOf(2569)).toHaveLength(1);
    expect(await yearOf(2570)).toEqual([]);
    expect(await eventsSeenBy(tab)).toEqual([]);
  });
});

describe('who may write Vaccine Rules', () => {
  it.each([
    [
      'seed',
      (tab: Browser, origin?: string) =>
        tab.post('/api/vaccine-rules/2570/defaults', { replace: true }, origin),
    ],
    [
      'clone',
      (tab: Browser, origin?: string) =>
        tab.post('/api/vaccine-rules/2571/clone', { from: 2569 }, origin),
    ],
  ])('nobody but an administrator may %s them', async (_what, write) => {
    await givenRule();
    await givenRule({ rule_id: 'to-be-replaced', fiscal_year: 2570 });
    const boss = await admin();
    const staff = await signedInAs({ id: 'U-2', google_id: 'synthetic-sub-2', role: 'user' });
    // A stored value that is no Role grants nothing (CONTEXT.md §35)
    const noRole = await signedInAs({ id: 'U-3', google_id: 'synthetic-sub-3', role: 'Admin' });

    expect((await write(staff)).status).toBe(403);
    expect((await write(noRole)).status).toBe(403);
    expect((await write(browser())).status).toBe(401);
    expect((await write(boss, 'https://other.example.test')).status).toBe(403);

    expect((await yearOf(2570)).map((rule) => rule.rule_id)).toEqual(['to-be-replaced']);
    expect(await yearOf(2571)).toEqual([]);
    expect(await eventsSeenBy(boss)).toEqual([]);
  });
});
