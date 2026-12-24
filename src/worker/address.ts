import { fiscalYearSchema, type RuleAgeGroup, ruleAgeGroupSchema } from '@shared/vaccineRules';
import type { Context } from 'hono';
import type { AppEnv } from './env';

export const yearOf = (c: Context<AppEnv>) =>
  fiscalYearSchema.safeParse(Number(c.req.param('fiscalYear')));

export type Scope = { fiscal_year: number; age_group: RuleAgeGroup };

/** The Fiscal Year and Age Group in the address, or `null` when one of them does not exist. */
export function addressOf(c: Context<AppEnv>): Scope | null {
  const fiscalYear = yearOf(c);
  const ageGroup = ruleAgeGroupSchema.safeParse(c.req.param('ageGroup'));
  if (!fiscalYear.success || !ageGroup.success) return null;
  return { fiscal_year: fiscalYear.data, age_group: ageGroup.data };
}

export const NO_SUCH_ADDRESS = 'No such Fiscal Year or Age Group.';
