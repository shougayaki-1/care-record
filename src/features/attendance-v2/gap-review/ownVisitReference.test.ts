import { describe, expect, it } from 'vitest';
import { projectOwnVisitReference } from './ownVisitReference';

const date = '2026-06-30';
const observed = (intervals: unknown, incomplete = false) => ({ workDate: date, status: 'observed', intervals, incomplete });

describe('approved visit time reference', () => {
  it('shows only documented visit coverage, bounded gaps and overlaps in seconds', () => {
    expect(projectOwnVisitReference(observed([[38100, 39600], [35100, 36900], [32400, 36000]]), date)).toEqual({
      state: 'observed', workDate: date, incomplete: false,
      visits: [[32400, 36000], [35100, 36900], [38100, 39600]],
      overlaps: [[35100, 36000]], gaps: [[36900, 38100]], documentedSeconds: 6000,
    });
  });

  it('neither double-counts touching, duplicated nor nested ranges, nor turns edges into gaps', () => {
    expect(projectOwnVisitReference(observed([[0, 1], [1, 5], [2, 4], [3, 5], [86399, 86400]]), date))
      .toMatchObject({ overlaps: [[2, 5]], gaps: [[5, 86399]], documentedSeconds: 6 });
    expect(projectOwnVisitReference(observed([[10, 20], [10, 20]]), date))
      .toMatchObject({ overlaps: [[10, 20]], gaps: [], documentedSeconds: 10 });
  });

  it('retains verified spans but suppresses gap readings if evidence is partial', () => {
    expect(projectOwnVisitReference(observed([[10, 20], [30, 40]], true), date))
      .toMatchObject({ incomplete: true, visits: [[10, 20], [30, 40]], gaps: [], documentedSeconds: 20 });
  });

  it('does not interpret inaccessible, empty or mismatched evidence as labor', () => {
    expect(projectOwnVisitReference(observed([]), date)).toMatchObject({ visits: [], gaps: [] });
    for (const invalid of [null, { ...observed([]), workerId: 'private' }, observed([[0.1, 1]]), observed([[-1, 10]]),
      observed([[29, 29]]), observed([[900, 86401]]), observed(Array.from({ length: 65 }, () => [0, 100])),
      { ...observed([]), workDate: '2026-07-01' }]) {
      expect(projectOwnVisitReference(invalid, date)).toEqual({ state: 'held', workDate: date, reason: 'read-unconfirmed' });
    }
    expect(projectOwnVisitReference({ workDate: date, status: 'source-unconfirmed' }, date))
      .toEqual({ state: 'held', workDate: date, reason: 'source-unconfirmed' });
    expect(projectOwnVisitReference({ workDate: date, status: 'different-source' }, date))
      .toEqual({ state: 'held', workDate: date, reason: 'different-source' });
  });
});
