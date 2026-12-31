import { describe, expect, it } from 'vitest';
import { headline, warnings, warningReasons } from './warnings';

const status = {
  from: '2026-12-30', until: '2026-12-31', actual: 25200, plan: 7200, target: 36000, reached: 90,
  missing: 0, serious: false, hold: false, actualExceeded: false, worker: null, risk: [],
  checks: { combined: false, average2: null }, overtime: 0, holiday: 0, incomplete: true,
};

describe('通常の勤務時間の警告', () => {
  it('単独の目標警告と法定指標の保留を混同しない', () => {
    const [row] = warnings.parse([status]);
    expect(headline(row)).toBe('勤務目標の90%に到達');
    expect(warningReasons(row)).toEqual({ review: [], unknown: ['2か月平均80時間'] });
  });
  it('重大な確認を先にまとめ、過剰な情報は表示しない', () => {
    const [row] = warnings.parse([status, { ...status, worker: '担当職員', serious: true, actualExceeded: true,
      checks: { combined: true, average2: false }, risk: ['rest','run','days'] }]);
    expect(headline(row)).toContain('承認済み実績');
    expect(warningReasons(row).review).toEqual(['単月100時間（休日を含む）','勤務間隔の不足','連続勤務日数の超過','休日の不足']);
    expect(warnings.safeParse([{ ...status, payroll: 0 }]).success).toBe(false);
    expect(warnings.safeParse([{ ...status, checks: { unconfirmed: false } }]).success).toBe(false);
    expect(warnings.safeParse([{ ...status, plan: -1 }]).success).toBe(false);
  });
});
