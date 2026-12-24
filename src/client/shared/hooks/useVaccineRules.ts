import { useQuery } from '@tanstack/react-query';
import { fetchVaccineRules } from '../lib/api';
import { markSourceAware } from '@shared/vaccine/ruleEngine';

export const useVaccineRules = (fiscalYear: number, ageGroup: string) => {
  const queryKey = ['vaccineRules', fiscalYear, ageGroup];

  const {
    data: rules,
    isLoading,
    error,
  } = useQuery({
    queryKey,
    queryFn: async () => markSourceAware(await fetchVaccineRules(fiscalYear, ageGroup)),
    staleTime: 5 * 60 * 1000, // Cache for 5 minutes
  });

  return {
    rules: rules || [],
    isLoading,
    error: error ? error.message : null,
  };
};
