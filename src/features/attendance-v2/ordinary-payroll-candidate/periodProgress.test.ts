import { describe, expect, it } from 'vitest';
import { periodProgress } from './periodProgress';

describe('給与期の集計状況', () => {
  const now = Date.parse('2026-12-01T00:00:00Z');
  const updatedAt = '2026-11-30T16:00:00.000000+00:00';
  it('変更ありのときは前回の日時だけを日本時間で表示する', () => {
    expect(periodProgress({ status: 'pending', updatedAt }, now)).toContain('前回の集計 2026/12/1 01:00');
    expect(periodProgress({ status: 'retry', updatedAt: null }, now)).toContain('再試行');
    expect(periodProgress({ status: 'difference', updatedAt }, now)).toContain('差額');
  });
  it('日時が不明または不正な最新扱いと、任意の明細値を受け取らない', () => {
    for (const input of [{ status: 'current', updatedAt: null }, { status: 'current', updatedAt, amount: 0 },
      { status: 'current', updatedAt: '2026-12-02T01:00:00Z' }, { status: 'paid', updatedAt }]) {
      expect(periodProgress(input, now)).toBeUndefined();
    }
  });
});
