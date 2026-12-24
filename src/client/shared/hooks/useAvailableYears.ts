import { useQuery } from '@tanstack/react-query';
import { fetchFiscalYears } from '../lib/api';
import { getCurrentFiscalYear } from '../utils/dateUtils';

/** The Fiscal Years to choose from, newest first. Until they are known: the current one. */
export function useAvailableYears() {
  const {
    data: years,
    isLoading,
    error,
  } = useQuery({
    queryKey: ['availableYears'],
    queryFn: fetchFiscalYears,
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
  });

  return {
    years: years ?? [getCurrentFiscalYear()],
    isLoading,
    error: error ? error.message : null,
  };
}
