import { describe, expect, it } from 'vitest';
import { asDays, asDuration, readAmount, type LeaveSummary } from './contract';
const lot: LeaveSummary = {
  kind: 'statutory', label: '年次有給休暇', dayMinutes: 480, fullDay: true, halfBoundary: 780,
  granted: 1920, carried: 960, remaining: 2400, hourly: 120, required: 4, due: '2027-01-06', expires: '2027-01-07',
};

function form(unit: string, start?: string, end?: string) {
  const data = new FormData();
  data.set('unit', unit);
  if (start) data.set('from', start);
  if (end) data.set('until', end);
  return data;
}

describe('休暇の申請単位', () => {
  it('日・前後半・時間の条件を分け、日数を切り捨てない', () => {
    expect(readAmount(form('day'), lot)).toEqual({ p_unit: 'day' });
    expect(readAmount(form('pm'), { ...lot, fullDay: false })).toEqual({ p_unit: 'pm' });
    expect(readAmount(form('hour','10:30','12:30'), lot)).toEqual({ p_unit: 'hour', p_from: 630, p_until: 750 });
    expect(asDays(1920, 480)).toBe('4日');
    expect(asDays(1680, 480)).toBe('3.5日');
    expect(asDays(1860, 480)).toBe('3日7時間');
    expect(asDuration(28800)).toBe('8時間');
  });
  it('重複、端数、時刻の逆転、範囲外・残数不足を送信しない', () => {
    const twice = form('day');
    twice.append('unit','am');
    for (const entry of [twice, form('hour'), form('hour','10:00','09:00'), form('hour','08:00','09:20'),
      form('hour','09:00','12:00'), form('day','09:00'), form('hour','24:00','25:00')]) {
      expect(readAmount(entry, lot)).toBeNull();
    }
    expect(readAmount(form('day'), { ...lot, remaining: 479 })).toBeNull();
    expect(readAmount(form('am'), { ...lot, halfBoundary: null })).toBeNull();
    expect(readAmount(form('hour','09:00','10:00'), { ...lot, hourly: null })).toBeNull();
  });
});
