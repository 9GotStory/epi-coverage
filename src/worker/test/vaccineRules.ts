import { apiErrorSchema } from '@shared/apiError';
import { auditLogAnswerSchema } from '@shared/auditLog';
import { ruleAgeGroupSchema, vaccineRulesAnswerSchema } from '@shared/vaccineRules';
import { env } from 'cloudflare:workers';
import { expect } from 'vitest';
import { resetAccounts } from './accounts';
import { type Browser, browser, signedInAs } from './signIn';

/** Vaccine Rules in the local D1, and how a browser sees them. All data is synthetic. */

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

/** Writes a rule straight to D1, so that a test chooses every column, also those no request can set. */
export const givenRule = (overrides: Partial<Record<keyof typeof storedRule, unknown>> = {}) => {
  const rule = { ...storedRule, ...overrides };
  return env.DB.prepare(
    `INSERT INTO vaccine_rules (${Object.keys(rule).join(', ')})
     VALUES (${Object.keys(rule).fill('?').join(', ')})`,
  )
    .bind(...Object.values(rule))
    .run();
};

export const rulesOf = async (fiscalYear: number, ageGroup: string, tab: Browser = browser()) => {
  const response = await tab.get(`/api/vaccine-rules/${fiscalYear}/${ageGroup}`);
  expect(response.status).toBe(200);
  return vaccineRulesAnswerSchema.parse(await response.json()).rules;
};

export const AGE_GROUPS = ruleAgeGroupSchema.options;

/** Every rule of a Fiscal Year. */
export const yearOf = async (fiscalYear: number) =>
  (await Promise.all(AGE_GROUPS.map((ageGroup) => rulesOf(fiscalYear, ageGroup)))).flat();

/** The Audit Log as an administrator reads it, oldest first. */
export const eventsSeenBy = async (tab: Browser) =>
  auditLogAnswerSchema
    .parse(await (await tab.get('/api/audit-log')).json())
    .events.map(({ email, action, details }) => ({ email, action, details }))
    .reverse();

export const codeOf = async (response: Response) =>
  apiErrorSchema.parse(await response.json()).error.code;

export const admin = () => signedInAs({ role: 'admin', email: 'boss@example.test' });

export const resetRules = async () => {
  await resetAccounts();
  await env.DB.prepare('DELETE FROM vaccine_rules').run();
};
