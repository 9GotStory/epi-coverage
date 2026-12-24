import type { GroupSummary } from '@shared/vaccine/groupSummary';

/**
 * Persisted-summary presentation shape (Issue #23): every newly generated summary carries the
 * denominator contract of `GroupSummary`, but historical snapshots may predate it — the denominator fields
 * are OPTIONAL here so legacy rows stay consumable without fabricating values.
 */
export type LegacyCompatibleGroupSummary = Omit<
  GroupSummary,
  | 'view2ApplicableTotal'
  | 'view2PendingCount'
  | 'view2NotEvaluableCount'
  | 'view2ReviewCount'
  | 'facilityBreakdownV1'
  | 'facilityBreakdownV2'
> &
  Partial<
    Pick<
      GroupSummary,
      'view2ApplicableTotal' | 'view2PendingCount' | 'view2NotEvaluableCount' | 'view2ReviewCount'
    >
  > &
  /** Issue #200 (ADR-0014): the server sends the Facility Breakdown only to a signed-in caller. */
  Partial<Pick<GroupSummary, 'facilityBreakdownV1' | 'facilityBreakdownV2'>>;

/**
 * Issue #80: renderability gate for a stored snapshot before the Dashboard cards
 * dereference it. `getSummary` previously checked only truthiness, so a
 * parseable-but-fieldless `summaryData` row made `view2Coverage.toFixed` throw
 * (a crash, not a wrong number). A snapshot is renderable when every field the
 * cards and the expanded view dereference is present with the right type —
 * legacy snapshots qualify (the denominator fields are optional and handled
 * defensively downstream). Anything else presents as "ยังไม่มีข้อมูลสรุป".
 */
export function isRenderableGroupSummary(value: unknown): value is LegacyCompatibleGroupSummary {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const summary = value as Record<string, unknown>;
  const numericFields = [
    'total',
    'view1PassedDoses',
    'view1TotalDoses',
    'view1Coverage',
    'view2Passed',
    'view2Coverage',
  ];
  if (
    !numericFields.every(
      (field) => typeof summary[field] === 'number' && Number.isFinite(summary[field]),
    )
  )
    return false;
  const arrayFields = ['view1Breakdown', 'view2Breakdown'];
  if (!arrayFields.every((field) => Array.isArray(summary[field]))) return false;
  // Issue #200: an anonymous caller receives no Facility Breakdown; when present it must be an array.
  return ['facilityBreakdownV1', 'facilityBreakdownV2'].every(
    (field) => summary[field] === undefined || Array.isArray(summary[field]),
  );
}
