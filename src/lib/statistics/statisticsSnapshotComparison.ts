import { isDeepStrictEqual } from 'node:util';

import type { StatisticsData } from '@/app/actions/statistics';
import type { InternalWorkRecordForAggregation } from '@/utils/statisticsAggregation';

type V1StatisticsData = Omit<StatisticsData, 'internalWorkRecords'> & {
  readonly internalWorkRecords: ReadonlyArray<InternalWorkRecordForAggregation>;
};

type ComparisonScope = { organizationId: string; month: string };

export type StatisticsSnapshotComparison =
  | { status: 'match' }
  | { status: 'held'; reason: 'comparison_limit' | 'legacy_order_unverified' | 'scope_unverified' | 'invalid_receipt' | 'scope_mismatch' | 'not_legacy_staff_mode' | 'output_mismatch' };

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, fields: string[]) {
  return isDeepStrictEqual(Object.keys(value).sort(), [...fields].sort());
}

/** An isolated comparison only. No result data is accepted or exposed on failure. */
export function compareStatisticsSnapshot(
  scope: ComparisonScope,
  legacy: V1StatisticsData,
  candidate: unknown,
): StatisticsSnapshotComparison {
  if (legacy.staffIdentityPreviewEnabled === true) {
    return { status: 'held', reason: 'not_legacy_staff_mode' };
  }

  if (!record(candidate)) return { status: 'held', reason: 'invalid_receipt' };

  if (candidate.status === 'incomplete' && exactKeys(candidate, ['status', 'reason'])
    && (candidate.reason === 'comparison_limit' || candidate.reason === 'legacy_order_unverified' || candidate.reason === 'scope_unverified')) {
    return { status: 'held', reason: candidate.reason };
  }

  if (candidate.status !== 'comparison_only' || candidate.version !== 1
    || !exactKeys(candidate, ['status', 'version', 'organizationId', 'month', 'data'])
    || !record(candidate.data) || !exactKeys(candidate.data, ['shiftsWithLinks', 'reports', 'premiumTypes', 'internalWorkRecords'])
    || !Object.values(candidate.data).every(Array.isArray)) {
    return { status: 'held', reason: 'invalid_receipt' };
  }

  if (candidate.organizationId !== scope.organizationId || candidate.month !== scope.month) {
    return { status: 'held', reason: 'scope_mismatch' };
  }

  // Strict value comparison preserves array order, missing values, nulls,
  // booleans and numeric types. Object property order is not semantic.
  return isDeepStrictEqual(candidate.data, legacy)
    ? { status: 'match' }
    : { status: 'held', reason: 'output_mismatch' };
}
