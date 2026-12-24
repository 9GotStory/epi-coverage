import { calendarDay, fullMonthsBetween, thaiCalendarDay } from '@shared/vaccine/calendarDay';
import type { EpiAge } from '@shared/vaccine/hdcSourceFields';
import type { RuleAgeGroup } from '@shared/vaccineRules';

export const getAgeGroupFromTable = (table: string): RuleAgeGroup => {
  switch (table) {
    case 'Epi_1_Year':
      return '1yr';
    case 'Epi_2_Year':
      return '2yr';
    case 'Epi_3_Year':
      return '3yr';
    case 'Epi_5_Year':
      return '5yr';
    default:
      return '1yr';
  }
};

export const getAgeFromTable = (table: string): EpiAge => {
  switch (table) {
    case 'Epi_1_Year':
      return 1;
    case 'Epi_2_Year':
      return 2;
    case 'Epi_3_Year':
      return 3;
    case 'Epi_5_Year':
      return 5;
    default:
      return 1;
  }
};

/** Issue #267: the rule engine's count of full months, on the Thai calendar day. */
export const getAgeString = (birthDateString: string): string => {
  const birthDay = calendarDay(birthDateString);
  if (!birthDay) return '';
  const months = fullMonthsBetween(birthDay, thaiCalendarDay(new Date()));

  const y = Math.floor(months / 12);
  const m = months % 12;

  if (y > 0 && m > 0) return `${y} ปี ${m} เดือน`;
  if (y > 0) return `${y} ปี`;
  return `${m} เดือน`;
};
