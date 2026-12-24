import type { RuleAgeGroup } from '@shared/vaccineRules';
import { useQuery } from '@tanstack/react-query';
import { fetchEpiRecords } from '../lib/api';
import type { EpiRecord } from '../types';
import { useAuth } from '../contexts/AuthContext';

interface UseEpiDataResult {
  data: EpiRecord[];
  isLoading: boolean;
  error: string | null;
  asOfDate: string | null;
  refetch: () => Promise<unknown>;
}

/** The Active Records of the signed-in User's Facility, and their As-of Date. */
export function useEpiData(ageGroup: RuleAgeGroup, fiscalYear: number): UseEpiDataResult {
  const { user } = useAuth();
  const hoscode = user?.hoscode ?? '';

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['epiData', hoscode, ageGroup, fiscalYear],
    queryFn: () => fetchEpiRecords(fiscalYear, ageGroup, hoscode),
    enabled: !!user,
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
  });

  return {
    data: data?.records || [],
    isLoading,
    error: error ? error.message : null,
    asOfDate: data?.asOfDate || null,
    refetch,
  };
}
