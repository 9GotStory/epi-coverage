import type { DashboardSummary } from '@shared/dashboardSummaries';

export type { FacilityBreakdownEntry, VaccineBreakdownEntry } from '@shared/dashboardSummaries';

/** The Age Groups, as the pages name them. */
export type EpiTargetTable = 'Epi_1_Year' | 'Epi_2_Year' | 'Epi_3_Year' | 'Epi_5_Year';

export type DashboardSummaryData = DashboardSummary;

/** A Dashboard Summary (CONTEXT.md §44) of the period that was asked for: at most one per table and Fiscal Year. */
export interface DashboardSummaryRow {
  targetTable: EpiTargetTable;
  fiscalYear: number;
  summaryData: DashboardSummaryData;
  /** When it was computed. */
  updated_at: string;
}
