/** @vitest-environment jsdom */
/** An age-group page never reads a Fiscal Year that is not among the available ones. */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { EpiDashboard } from './EpiDashboard';
import { EpiDashboard2Yr } from '../../vaccine-2yr/components/EpiDashboard2Yr';
import { EpiDashboard3Yr } from '../../vaccine-3yr/components/EpiDashboard3Yr';
import { EpiDashboard5Yr } from '../../vaccine-5yr/components/EpiDashboard5Yr';
import { useEpiData } from '../../../shared/hooks/useEpiData';
import { useAvailableYears } from '../../../shared/hooks/useAvailableYears';
import { getCurrentFiscalYear } from '../../../shared/utils/dateUtils';

vi.mock('../../../widgets/layout/SubNav', () => ({ SubNav: () => null }));
vi.mock('../../../shared/hooks/useEpiData', () => ({
  useEpiData: vi.fn(() => ({ data: [], isLoading: false, error: null, asOfDate: null })),
}));
vi.mock('../../../shared/hooks/useAvailableYears', () => ({ useAvailableYears: vi.fn() }));
vi.mock('./View1Individual', () => ({ View1Individual: () => null }));
vi.mock('../../vaccine-2yr/components/View1Individual2Yr', () => ({
  View1Individual2Yr: () => null,
}));
vi.mock('../../vaccine-3yr/components/View1Individual3Yr', () => ({
  View1Individual3Yr: () => null,
}));
vi.mock('../../vaccine-5yr/components/View1Individual5Yr', () => ({
  View1Individual5Yr: () => null,
}));

afterEach(cleanup);

const currentYear = getCurrentFiscalYear();

it.each([
  ['1 year', EpiDashboard],
  ['2 years', EpiDashboard2Yr],
  ['3 years', EpiDashboard3Yr],
  ['5 years', EpiDashboard5Yr],
])('%s: falls back to the latest available year', (_label, Page) => {
  const readYear = (years: number[]) => {
    vi.mocked(useAvailableYears).mockReturnValue({ years, isLoading: false, error: null });
    render(<Page />);
    cleanup();
    return vi.mocked(useEpiData).mock.lastCall?.[1];
  };

  expect(readYear([currentYear, currentYear - 1])).toBe(currentYear);
  expect(readYear([currentYear - 1, currentYear - 2])).toBe(currentYear - 1);
});
