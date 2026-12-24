/** Issue #245 — the Fiscal Years a User can choose, over HTTP. All data is synthetic. */
import { fiscalYearsAnswerSchema } from '@shared/fiscalYears';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { givenRecord, resetRecords } from './test/epiRecords';
import { browser } from './test/signIn';
import { givenRule } from './test/vaccineRules';

beforeEach(async () => {
  await resetRecords();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T00:00:00.000Z') });
});
afterEach(() => {
  vi.useRealTimers();
});

const yearsSeen = async () => {
  const response = await browser().get('/api/fiscal-years');
  expect(response.status).toBe(200);
  return fiscalYearsAnswerSchema.parse(await response.json()).fiscal_years;
};

it('has the current Fiscal Year when nothing is stored', async () => {
  expect(await yearsSeen()).toEqual([2570]);
});

it('has every year with Active Records or Vaccine Rules once, newest first', async () => {
  await givenRule({ fiscal_year: 2568 });
  await givenRule({ rule_id: 'B', fiscal_year: 2571 });
  await givenRecord({ fiscal_year: 2569 });
  await givenRecord({ fiscal_year: 2569, pid: '2' });
  await givenRecord({ fiscal_year: 2568 });
  await givenRecord({ fiscal_year: 2566, is_active: 0 });

  expect(await yearsSeen()).toEqual([2571, 2570, 2569, 2568]);
});

it('starts the new Fiscal Year on 1 October in Thailand, when it is still September in UTC', async () => {
  vi.setSystemTime('2027-09-30T16:59:59.000Z');
  expect(await yearsSeen()).toEqual([2570]);
  vi.setSystemTime('2027-09-30T17:00:00.000Z');
  expect(await yearsSeen()).toEqual([2571]);
});
