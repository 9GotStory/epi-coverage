import { useQuery } from '@tanstack/react-query';
import { fetchDashboardSummaries } from '../lib/api';

export const useDashboardSummariesMultiYear = (fiscalYears: number[]) => {
  const { data, isLoading, error } = useQuery({
    queryKey: ['dashboardSummariesMultiYear', fiscalYears],
    queryFn: () => fetchDashboardSummaries(fiscalYears),
    enabled: fiscalYears.length > 0,
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
  });

  return {
    data: data || [],
    isLoading,
    error: error ? error.message : null,
  };
};
