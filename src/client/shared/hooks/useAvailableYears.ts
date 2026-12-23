import { useQuery } from '@tanstack/react-query';
import { fetchApi } from '../lib/api';
import { getCurrentFiscalYear } from '../utils/dateUtils';

export function useAvailableYears() {
  const {
    data: years,
    isLoading,
    error,
  } = useQuery({
    queryKey: ['availableYears'],
    queryFn: async () => {
      const currentYear = getCurrentFiscalYear();
      const res = await fetchApi('getAvailableYears', {});

      if (res?.data && Array.isArray(res.data) && res.data.length > 0) {
        const fetchedYears = new Set<number>(res.data);
        // Ensure current year is always available as fallback
        fetchedYears.add(currentYear);

        // Sort descending
        return Array.from(fetchedYears).sort((a: number, b: number) => b - a);
      }
      return [currentYear];
    },
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
  });

  return {
    years: years ?? [getCurrentFiscalYear()],
    isLoading,
    error: error ? error.message : null,
  };
}
