import { describe, expect, it } from 'vitest';
import { projectOwnApprovedIntervals } from './ownApprovedIntervals';

const workDate = '2026-06-11';
const withBreak = { workDate, state: 'approved', workedSeconds: 25200, intervals: [
  { kind: 'work', startSecond: 32400, endSecond: 43200 },
  { kind: 'break', startSecond: 43200, endSecond: 46800 },
  { kind: 'work', startSecond: 46800, endSecond: 61200 },
] };
const unavailable = { state: 'unavailable' };

describe('approved manual intervals projection', () => {
  it('keeps explicit breaks separate and does not infer the hours from a duration', () => {
    expect(projectOwnApprovedIntervals(withBreak, workDate)).toEqual({ state: 'approved', workedSeconds: 25200,
      breakSeconds: 3600, intervals: withBreak.intervals });
    expect(projectOwnApprovedIntervals({ workDate, state: 'approved', workedSeconds: 3,
      intervals: [{ kind: 'work', startSecond: 86397, endSecond: 86400 }] }, workDate)).toEqual({ state: 'approved',
      intervals: [{ kind: 'work', startSecond: 86397, endSecond: 86400 }], workedSeconds: 3, breakSeconds: null });
  });

  it.each(['not-approved', 'remanded', 'nonwork', 'future', 'visit-reference'])(
    'keeps %s distinct without old or pending intervals', state => {
      expect(projectOwnApprovedIntervals({ workDate, state }, workDate)).toEqual({ state });
      expect(projectOwnApprovedIntervals({ ...withBreak, state }, workDate)).toEqual(unavailable);
    });

  it.each([
    { ...withBreak, workDate: '2026-06-10' }, { ...withBreak, approvalVersion: 55 },
    { ...withBreak, workedSeconds: 25000 }, { ...withBreak, intervals: null },
    { ...withBreak, intervals: [withBreak.intervals[0], withBreak.intervals[2]] },
    { ...withBreak, intervals: [withBreak.intervals[0], { kind: 'work', startSecond: 42800, endSecond: 55000 }] },
    { ...withBreak, intervals: [{ kind: 'work', startSecond: 86000, endSecond: 86401 }] },
    { ...withBreak, intervals: [{ kind: 'work', startSecond: 86000, endSecond: 86399.5 }] },
    { ...withBreak, intervals: [{ kind: 'break', startSecond: 32400, endSecond: 46800 }, withBreak.intervals[2]] },
    { ...withBreak, intervals: [withBreak.intervals[0], { kind: 'break', startSecond: 43200, endSecond: 46800 }] },
    { ...withBreak, intervals: [withBreak.intervals[0], { kind: 'unknown', startSecond: 43200, endSecond: 46800 }] },
  ])('rejects malformed approval data: %j', response => {
    expect(projectOwnApprovedIntervals(response, workDate)).toEqual(unavailable);
  });
});
