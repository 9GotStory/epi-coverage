import { useQuery } from '@tanstack/react-query';
import { fetchOpenData } from '../lib/api';
import { getHdcAgeReport, summarizeHdcAgeAnnual } from '../utils/hdcAnnualReference';

/** Optional on-demand aggregate HDC report, restricted to the selected year and age. */
export function useHdcAgeAnnualReference(fiscalYear: number, ageGroup: string, enabled: boolean) {
  const isSupported = getHdcAgeReport(ageGroup) !== null;
  const query = useQuery({
    queryKey: ['hdcAgeAnnualReference', ageGroup, fiscalYear],
    enabled: enabled && isSupported,
    retry: false,
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const config = getHdcAgeReport(ageGroup);
      if (!config) throw new Error('ไม่รองรับรายงานสำหรับกลุ่มอายุนี้');
      const records = await fetchOpenData(fiscalYear, config.table);
      return summarizeHdcAgeAnnual(records, fiscalYear, ageGroup);
    },
  });
  return {
    reference: query.data ?? null,
    isLoading: enabled && query.isLoading && isSupported,
    error: query.error ? query.error.message : null,
  };
}
