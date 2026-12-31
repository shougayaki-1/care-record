import { expect, it } from 'vitest';
import { readPunchDay } from './punchDay';

const day = ['clock_in', 'break_start', 'break_end', 'clock_out'].map((kind, i) =>
  ({ kind, occurredAtMs: [0, 3600000, 4500000, 8100000][i], syncedAtMs: 9000000 }));
it('keeps exact work and rest separate and waits for the missing counterpart', () => {
  expect(readPunchDay(day).message).toContain('実働 7200秒、休憩 900秒');
  expect(readPunchDay(day.slice(0, 2)).message).toContain('休憩終了');
  expect(readPunchDay(day.slice(0, 3)).message).toContain('退勤');
});
it('retains the history but holds totals on missing, duplicate or disputed punches', () => {
  for (const list of [day.slice(1), [day[0], ...day], [day[0], day[1], day[3]], [...day.slice(0, 3), { ...day[3], syncedAtMs: 1 }]]) {
    expect(readPunchDay(list).message).toContain('保留');
  }
  expect(readPunchDay(null).view.state).toBe('unavailable');
});
