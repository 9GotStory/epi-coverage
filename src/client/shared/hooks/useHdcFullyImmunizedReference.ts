import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchOpenData } from '../lib/api';
import { HDC_FULLY_IMMUNIZED_TABLE, summarizeHdcFullyImmunized } from '../utils/hdcAnnualReference';

/**
 * On-demand HDC Fully Immunized figure for one Age Group and year. A failed
 * request and rows that fail validation are reported apart (Issue #186).
 */
export function useHdcFullyImmunizedReference(
  fiscalYear: number,
  ageGroup: string,
  enabled: boolean,
) {
  // One s_epi_complete read per year serves all four Age Groups.
  const query = useQuery({
    queryKey: ['hdcFullyImmunized', fiscalYear],
    enabled,
    retry: false,
    staleTime: 5 * 60 * 1000,
    queryFn: () => fetchOpenData(fiscalYear, HDC_FULLY_IMMUNIZED_TABLE),
  });
  const figure = useMemo(() => {
    if (!query.data) return { reference: null, invalidReason: null };
    try {
      return {
        reference: summarizeHdcFullyImmunized(query.data, fiscalYear, ageGroup),
        invalidReason: null,
      };
    } catch (e) {
      return { reference: null, invalidReason: e instanceof Error ? e.message : String(e) };
    }
  }, [query.data, fiscalYear, ageGroup]);
  return {
    ...figure,
    isLoading: enabled && query.isLoading,
    requestError: query.error ? query.error.message : null,
  };
}
