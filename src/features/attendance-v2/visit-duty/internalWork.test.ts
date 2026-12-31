import { describe, expect, it } from 'vitest';
import { initialDutyFromRecords } from './visitDutyDifferences';
import { visitDutySourceCovered, visitDutySource } from './visitDutyContract';

const source = visitDutySource.parse({
  revisionPin: 'a'.repeat(64), status: 'observed',
  intervals: [{ startSecond: 28800, endSecond: 46800 }],
  internal: [{ startSecond: 39600, endSecond: 57600, declaredSeconds: 18000 }],
});
describe('内勤を含む勤務候補', () => {
  it('原本を残し、提供5時間と内勤5時間の重複2時間を一度だけ数える', () => {
    const intervals = initialDutyFromRecords(source);
    expect(intervals.map(i => [i.category, i.endSecond - i.startSecond])).toEqual([['service',18000],['internal',10800]]);
    expect(visitDutySourceCovered(source, { kind: 'work', complete: true, intervals })).toBe(true);
    expect(visitDutySourceCovered(source, { kind: 'work', complete: true, intervals: intervals.slice(0,1) })).toBe(false);
    expect(source.internal?.[0].startSecond).toBe(39600);
  });
  it('10分の小数時間0.17は原本精度で照合し、実働600秒を保持する', () => {
    const short = { ...source, intervals: [], internal: [{ startSecond: 36000, endSecond: 36600, declaredSeconds: 612 }] };
    const intervals = initialDutyFromRecords(short);
    expect(intervals[0].endSecond - intervals[0].startSecond).toBe(600);
    expect(visitDutySourceCovered(short,{kind:'work',complete:true,intervals})).toBe(true);
    expect(visitDutySourceCovered(short,{kind:'work',complete:true,intervals:[{...intervals[0],endSecond:36540}]})).toBe(false);
  });
  it('内勤のみでも非勤務にせず、量の不一致は本人の実態確認と独立確認へ', () => {
    const mismatch = { ...source, intervals: [], internal: [{ startSecond: 3600, endSecond: 14400, declaredSeconds: 7200 }] };
    expect(initialDutyFromRecords(mismatch)).toEqual([]);
    expect(visitDutySourceCovered(mismatch, { kind: 'no-work', complete: true, intervals: [] })).toBe(false);
    expect(visitDutySourceCovered(mismatch, { kind: 'work', complete: true, intervals: [
      { kind:'work',category:'internal',startSecond:3600,endSecond:7200 },
      { kind:'break',category:'break',startSecond:7200,endSecond:10800 },
      { kind:'work',category:'internal',startSecond:10800,endSecond:14400 },
    ] })).toBe(true);
    expect(initialDutyFromRecords({...source,status:'partial'})).toEqual([]);
  });
});
