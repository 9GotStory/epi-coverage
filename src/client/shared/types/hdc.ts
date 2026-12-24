import type { EpiAge } from '@shared/vaccine/hdcSourceFields';
import type { EpiRecord } from './index';
export type { EpiAge };
export interface View1AgeProps {
  fiscalYear: number;
  quarter: number | 'all';
  data: EpiRecord[];
  isLoading: boolean;
  error: string | null;
  asOfDate: string | null;
}
