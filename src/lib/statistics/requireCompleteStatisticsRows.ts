import 'server-only';

import { ExpectedActionError } from '@/utils/errors';

/** Check the visible root rows of one read. This makes no claim about embedded rows or a shared DB snapshot. */
export function requireCompleteStatisticsRows<T>(rows: T[] | null, count: number | null): T[] {
  if (!Array.isArray(rows) || rows.length !== count) {
    throw new ExpectedActionError('VALIDATION_ERROR', '統計の対象をすべて取得できませんでした。集計とCSVの出力を保留しています。');
  }
  return rows;
}
