import { useCallback } from 'react';
import type { CoverageGoal } from '@shared/coverageGoals';
import { useQuery } from '@tanstack/react-query';
import { fetchCoverageGoals } from '../lib/api';

/**
 * The Coverage Goal (CONTEXT.md §55) a coverage value is compared against. The first that exists wins:
 * of the vaccine, of the view, then the general one; within each, of the Fiscal Year, then of every
 * year. `undefined` when none exists: a missing goal is never 0.
 */
export function resolveTargetValue(
  goals: readonly CoverageGoal[],
  quarter: number | 'all',
  view?: 1 | 2,
  vaccineKey?: string,
  fiscalYear?: number,
): number | undefined {
  const q = quarter === 'all' ? 4 : quarter;
  const scopes = [
    ...(vaccineKey ? [{ view: null, vaccine_group: vaccineKey }] : []),
    ...(view ? [{ view, vaccine_group: null }] : []),
    { view: null, vaccine_group: null },
  ];

  for (const scope of scopes) {
    const ofScope = goals.filter(
      (goal) =>
        goal.quarter === q &&
        goal.view === scope.view &&
        goal.vaccine_group === scope.vaccine_group,
    );
    const found =
      ofScope.find((goal) => goal.fiscal_year === fiscalYear) ??
      ofScope.find((goal) => goal.fiscal_year === null);
    if (found) return found.percent;
  }
  return undefined;
}

export function useTargetSettings() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['coverageGoals'],
    queryFn: fetchCoverageGoals,
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
    retry: 2,
  });

  const getTarget = useCallback(
    (
      quarter: number | 'all',
      view?: 1 | 2,
      vaccineKey?: string,
      fiscalYear?: number,
    ): number | undefined => resolveTargetValue(data ?? [], quarter, view, vaccineKey, fiscalYear),
    [data],
  );

  return { isLoading, isError, getTarget };
}
