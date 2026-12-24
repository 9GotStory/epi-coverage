import { fiscalYearSchema } from './vaccineRules';
import { z } from './zod';

/** `GET /api/fiscal-years`: the Fiscal Years a User can choose, newest first. */
export const fiscalYearsAnswerSchema = z.object({ fiscal_years: z.array(fiscalYearSchema) });

export type FiscalYearsAnswer = z.infer<typeof fiscalYearsAnswerSchema>;
