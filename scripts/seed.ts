import { parseArgs } from 'node:util';
import type { RuleAgeGroup } from '../src/shared/vaccineRules';
import { thaiCalendarDay, thaiFiscalYear } from '../src/shared/vaccine/calendarDay.ts';
import { developerDatabase, Refusal, runCommand, explainingFailure } from './developerDatabase.ts';
import { seedRecords } from './syntheticRecords.ts';
import { writeToD1 } from './syntheticSession.ts';

/**
 * `pnpm seed`: writes synthetic Individual EPI Records to the local or the staging database
 * (docs/deployment.md, Issue #245). There is no option for production.
 */

const USAGE = 'Usage: pnpm seed [--fiscal-year <2501-2999>] [--staging]';

const AGE_GROUPS: RuleAgeGroup[] = ['1yr', '2yr', '3yr', '5yr'];

function readArguments() {
  try {
    const { values } = parseArgs({
      options: {
        'fiscal-year': {
          type: 'string',
          default: String(thaiFiscalYear(thaiCalendarDay(new Date()))),
        },
        staging: { type: 'boolean', default: false },
      },
    });
    const { 'fiscal-year': fiscalYear, staging } = values;
    // The year before it is written too, and D1 takes 2500 to 2999
    if (/^2(50[1-9]|5[1-9]\d|[6-9]\d\d)$/.test(fiscalYear))
      return { fiscalYear: Number(fiscalYear), staging };
  } catch {
    // An option that does not exist
  }
  throw new Refusal(USAGE);
}

function seed() {
  const { fiscalYear, staging } = readArguments();
  const target = developerDatabase(staging);
  const years = [fiscalYear - 1, fiscalYear];
  explainingFailure(target, () => {
    // One transaction each: all of them together would be too long for one command line
    for (const year of years)
      for (const ageGroup of AGE_GROUPS) writeToD1(target, seedRecords(ageGroup, year));
  });
  console.log(
    `Synthetic records of ${years.join(' and ')} are in ${staging ? 'staging' : 'the local database'}.`,
  );
}

runCommand(seed);
