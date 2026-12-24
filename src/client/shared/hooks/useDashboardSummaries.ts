import { useQuery } from '@tanstack/react-query';
import { fetchDashboardSummaries } from '../lib/api';

export function useDashboardSummaries(fiscalYear: number, quarter: number | 'all' = 'all') {
  const { data, isLoading, error } = useQuery({
    queryKey: ['dashboardSummaries', fiscalYear, quarter],
    queryFn: () => fetchDashboardSummaries([fiscalYear], quarter),
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
  });

  return {
    data: data || [],
    isLoading,
    error: error ? error.message : null,
  };
}
