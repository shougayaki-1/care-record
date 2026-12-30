import { describe, expect, it } from 'vitest';
import { compareMultiOfficeActualDay } from './multiOfficeActualDay';

const hour = 3600;
const midnight = Date.parse('2026-12-14T00:00:00+09:00') / 1000;
function office(id: string, start: number, end: number) {
  const scope = { employer: 'E', worker: 'W', organization: 'org-' + id, work: 'work-' + id };
  const binding = { office: id, assignmentRevision: 'assignment-' + id, employmentRevision: 'employment-1' };
  const selection = { scope, selectedSource: 'manual', ruleRevision: 'mode-2',
    resolutionContextRevision: 'settings-3', evidenceSnapshotRevision: 'read-4' } as const;
  const fact = { scope, id: 'source-' + id, revision: 'v2', kind: 'manual' as const,
    evidence: [{ state: 'confirmed' as const, startSecond: midnight + start * hour, endSecond: midnight + end * hour }] };
  return {
    expected: { ...binding, request: { ...selection, candidateRevision: 'candidate-5' } },
    observed: { ...binding, read: { ...selection, state: 'observed' as const, coverage: 'complete' as const,
      facts: [fact, { ...fact, kind: 'planned' as const }, { ...fact }] } },
  };
}
const a = office('A', 8, 13);
const b = office('B', 14, 18);
const day = { employer: 'E', worker: 'W', workDate: '2026-12-14', dailyLimitSeconds: 8 * hour,
  coverage: 'complete' as const, ruleRevision: 'daily-1', offices: [a.expected, b.expected] };
const rows = [a.observed, b.observed];

describe('#288 multi-office actual day', () => {
  it('A03 keeps both source versions and counts the gap, plan and resends zero times', () => {
    const result = compareMultiOfficeActualDay(true, day, [...rows].reverse());
    expect(result).toEqual(compareMultiOfficeActualDay(true, day, rows));
    expect(result).toMatchObject({ state: 'comparison-only', workedSeconds: 9 * hour,
      dailyExcessSeconds: hour, overlappingSeconds: 0, offices: ['A', 'B'].map((id, index) => ({
        office: id, assignmentRevision: 'assignment-' + id, evidenceSnapshotRevision: 'read-4',
        candidate: { confirmedSeconds: (5 - index) * hour, candidateRevision: 'candidate-5',
          selectedFacts: [{ id: 'source-' + id, revision: 'v2' }] },
      })) });
  });

  it('A19 preserves both 300-minute originals while holding allocation of the overlap', () => {
    const result = compareMultiOfficeActualDay(true, day, [a.observed, office('B', 11, 16).observed]);
    expect(result).toMatchObject({ state: 'comparison-only', workedSeconds: 480 * 60,
      overlappingSeconds: 120 * 60, dailyExcessSeconds: 0, allocation: 'held',
      offices: ['A', 'B'].map(office => ({ office, candidate: { confirmedSeconds: 300 * 60 } })) });
    if (result.state !== 'comparison-only') throw new Error('Expected a comparison');
    expect(result.intervals.map(part => part.activeReferences.length)).toEqual([1, 2, 1]);
  });

  it('counts a three-office overlap once, including when an interval ends at the next start', () => {
    const c = office('C', 10, 15);
    const d = office('D', 13, 14);
    const result = compareMultiOfficeActualDay(true, { ...day, offices: [...day.offices, c.expected, d.expected] },
      [a.observed, office('B', 11, 16).observed, c.observed, d.observed]);
    expect(result).toMatchObject({ state: 'comparison-only', workedSeconds: 8 * hour,
      overlappingSeconds: 5 * hour, dailyExcessSeconds: 0, allocation: 'held' });
  });

  it('does not reuse an original under another office binding', () => {
    const second = { ...a.expected, office: 'B', assignmentRevision: 'assignment-B' };
    expect(compareMultiOfficeActualDay(true, { ...day, offices: [a.expected, second] },
      [a.observed, { ...a.observed, office: 'B', assignmentRevision: 'assignment-B' }])).toEqual({ state: 'held' });
  });

  it('does not substitute estimated time or disjoint facts for confirmed evidence', () => {
    const fact = b.observed.read.facts[0];
    const estimated = { ...fact, evidence: [{ ...fact.evidence[0], state: 'estimated' as const,
      basis: 'recorded_gap_candidate' as const }] };
    const foreign = { ...fact, scope: { ...fact.scope, organization: 'other' } };
    for (const facts of [[estimated], [foreign], [fact, { ...fact, revision: 'old' }]]) {
      expect(compareMultiOfficeActualDay(true, day, [a.observed, { ...b.observed, read: { ...b.observed.read, facts } }]))
        .toEqual({ state: 'held' });
    }
  });

  it('requires an explicit opt-in before reading any scope', () => {
    const unreadable = new Proxy(day, { get() { throw new Error('read while disabled'); } });
    expect(compareMultiOfficeActualDay(undefined, unreadable, rows)).toEqual({ state: 'disabled' });
  });

  it.each([
    ['missing office', day, [a.observed]],
    ['duplicate read', day, [a.observed, a.observed]],
    ['duplicate expected office', { ...day, offices: [a.expected, a.expected] }, rows],
    ['partial roster', { ...day, coverage: 'partial' }, rows],
    ['other employer', { ...day, employer: 'other' }, rows],
    ['other worker', { ...day, worker: 'other' }, rows],
    ['missing rule', { ...day, ruleRevision: '' }, rows],
    ['invalid limit', { ...day, dailyLimitSeconds: 0 }, rows],
    ['invalid date', { ...day, workDate: '2026-02-30' }, rows],
    ['another day', { ...day, workDate: '2026-12-15' }, rows],
    ['midnight boundary', day, [a.observed, office('B', 20, 24).observed]],
    ['assignment changed', day, [a.observed, { ...b.observed, assignmentRevision: 'new' }]],
    ['employment changed', day, [a.observed, { ...b.observed, employmentRevision: 'new' }]],
    ['stale read', day, [a.observed, { ...b.observed, read: { ...b.observed.read, evidenceSnapshotRevision: 'old' } }]],
    ['partial day', day, [a.observed, { ...b.observed, read: { ...b.observed.read, coverage: 'partial' } }]],
  ] as const)('holds without disclosing partial evidence: %s', (_, input, reads) => {
    expect(compareMultiOfficeActualDay(true, input, reads)).toEqual({ state: 'held' });
  });
});
