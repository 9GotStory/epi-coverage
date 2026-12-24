/**
 * Which Coverage Goal (CONTEXT.md §55) a coverage value is compared against.
 *
 * Seam under test: `resolveTargetValue()` (useTargetSettings.ts) — the pure resolver the hook delegates
 * to. `undefined` is "ยังไม่กำหนดเป้า", never a goal of 0. That a goal is a number at all is the promise of
 * the database and of `fetchCoverageGoals` (Issue #80: a hand-written "ร้อยละ 95" once became NaN).
 *
 * All fixtures are synthetic. No real health data or identifiers.
 */
import { describe, expect, it } from 'vitest';
import { goal } from '../testing/coverageGoal';
import { resolveTargetValue } from './useTargetSettings';

describe('resolveTargetValue', () => {
  it('prefers a goal of the vaccine, then of the view, then the general one', () => {
    const goals = [
      goal({ percent: 50 }),
      goal({ view: 2, percent: 60 }),
      goal({ vaccine_group: 'mmr', percent: 70 }),
    ];
    expect(resolveTargetValue(goals, 'all', 2, 'mmr')).toBe(70);
    expect(resolveTargetValue(goals, 'all', 2, 'unknown-vaccine')).toBe(60);
    expect(resolveTargetValue(goals, 'all', 2)).toBe(60);
    expect(resolveTargetValue(goals, 'all', 1)).toBe(50);
    expect(resolveTargetValue(goals, 'all')).toBe(50);
  });

  it('prefers a goal of the Fiscal Year over one of every year, within the same scope', () => {
    const goals = [
      goal({ percent: 50 }),
      goal({ fiscal_year: 2569, percent: 80 }),
      goal({ view: 2, percent: 60 }),
    ];
    expect(resolveTargetValue(goals, 'all', undefined, undefined, 2569)).toBe(80);
    expect(resolveTargetValue(goals, 'all', undefined, undefined, 2570)).toBe(50);
    // The view wins over the year: a goal of the view for every year comes before the general one of 2569
    expect(resolveTargetValue(goals, 'all', 2, undefined, 2569)).toBe(60);
  });

  it('never uses the goal of another Fiscal Year or quarter', () => {
    const goals = [goal({ fiscal_year: 2569, percent: 80 }), goal({ quarter: 2, percent: 40 })];
    expect(resolveTargetValue(goals, 'all', undefined, undefined, 2570)).toBeUndefined();
    expect(resolveTargetValue(goals, 'all')).toBeUndefined();
    expect(resolveTargetValue(goals, 2)).toBe(40);
    expect(resolveTargetValue(goals, 1)).toBeUndefined();
  });

  it('reads the whole year as quarter 4, and 0 as a real goal', () => {
    expect(resolveTargetValue([goal({ quarter: 4, percent: 0 })], 'all')).toBe(0);
    expect(resolveTargetValue([], 'all')).toBeUndefined();
  });
});
