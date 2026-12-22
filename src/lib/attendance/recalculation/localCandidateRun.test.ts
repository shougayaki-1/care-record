import { describe, expect, it } from 'vitest';
import type { ChangeImpact, PeriodNode } from './contract';
import { runLocalRecalculationCandidates } from './localCandidateRun';

type Input = Parameters<typeof runLocalRecalculationCandidates>[0];
type Ports = Parameters<typeof runLocalRecalculationCandidates>[1];
type Read = Extract<Awaited<ReturnType<Ports['readCurrent']>>, { kind: 'read' }>;

const staff = { organizationId: 'synthetic-office', employerId: 'synthetic-employer', staffId: 'worker' };
const independent = { ...staff, staffId: 'another-worker' };
const day: PeriodNode = { key: 'z-day', subject: staff, kind: 'day', span: { startSecond: 0, endSecond: 60 }, dependsOn: [] };
const week: PeriodNode = { ...day, key: 'a-week', kind: 'week', span: { startSecond: 0, endSecond: 600 }, dependsOn: [day.key] };
const anotherDay: PeriodNode = { ...day, key: 'b-independent', subject: independent };
const change = (node: PeriodNode): ChangeImpact => ({
  kind: 'attributed', workId: node.key, before: null, after: { subject: node.subject, span: day.span },
});
const input = (): Input => ({
  admissionMode: 'formal', catalog: { nodes: [week, day, anotherDay], coverage: 'attested' },
  changes: [change(day), change(anotherDay)],
});
const evidence = (node: PeriodNode): Read => ({
  kind: 'read', target: node, mode: 'formal',
  current: {
    targetKey: node.key,
    version: { input: 'i1', rule: 'r1', calculation: 'c1', output: `out:${node.key}`, stateEpoch: 'epoch-1' },
    requiredKeys: ['source', ...node.dependsOn],
    evidence: [
      { key: 'source', kind: 'complete', revision: 'source-1' },
      ...node.dependsOn.map((key) => ({ key, kind: 'complete' as const, revision: `out:${key}` })),
    ],
  },
});
const computed = (node: PeriodNode): Awaited<ReturnType<Ports['calculate']>> =>
  ({ target: node, candidate: { snapshot: evidence(node).current, purpose: 'formal', status: 'complete' } });
const success = (key: string) => ({ key, status: 'review-candidate' });
const held = (key: string, reason: string) => ({ key, status: 'held', reasons: [reason] });

describe('local recalculation pass', () => {
  it.each([undefined, 'off', 'stopped', 'emergency-stop'] as const)(
    'does not inspect changes or invoke any port for admission %s',
    async (admissionMode) => {
      const action = async () => { throw new Error('must not run'); };
      const disabled: Input = {
        admissionMode,
        get catalog(): Input['catalog'] { throw new Error('must not inspect'); },
        changes: [],
      };
      await expect(runLocalRecalculationCandidates(disabled, { readCurrent: action, calculate: action }))
        .resolves.toEqual({ status: 'disabled' });
    },
  );

  it('runs only affected periods with ancestors first, independently rereading each result', async () => {
    const calls: string[] = [];
    const result = await runLocalRecalculationCandidates({
      ...input(),
      changes: [change(day)],
    }, {
      readCurrent: async (node) => { calls.push(`read:${node.key}`); return evidence(node); },
      calculate: async (node) => { calls.push(`compute:${node.key}`); return computed(node); },
    });
    expect(calls).toEqual([
      'read:z-day', 'compute:z-day', 'read:z-day',
      'read:a-week', 'compute:a-week', 'read:a-week',
    ]);
    expect(result).toEqual({ status: 'checked', impactCoverage: 'attested', outcomes: [
      success(week.key), success(day.key),
    ] });
  });

  it('isolates a calculation exception and skips only its dependents', async () => {
    const calls: string[] = [];
    const result = await runLocalRecalculationCandidates(input(), {
      readCurrent: async (node) => { calls.push(`read:${node.key}`); return evidence(node); },
      calculate: async (node) => {
        if (node.key === day.key) throw new Error('internal-only details');
        return computed(node);
      },
    });
    expect(calls).not.toContain(`read:${week.key}`);
    expect(result).toEqual({ status: 'checked', impactCoverage: 'attested', outcomes: [
      held(week.key, 'dependency-blocked'), success(anotherDay.key), { key: day.key, status: 'failed' },
    ] });
  });

  it.each(['input', 'rule', 'calculation', 'output', 'stateEpoch'] as const)(
    'holds the dependents and discards the result after an in-flight %s change',
    async (field) => {
      const shared = evidence(day);
      const result = await runLocalRecalculationCandidates(input(), {
        readCurrent: async (node) => node.key === day.key ? shared : evidence(node),
        calculate: async (node) => {
          if (node.key !== day.key) return computed(node);
          // The observed result even matches the new fact, but the originally
          // checked revision changed while the candidate work was in flight.
          Object.assign(shared.current.version, { [field]: 'now-changed' });
          return { target: node, candidate: { ...computed(node).candidate, snapshot: shared.current } };
        },
      });
      expect(result).toMatchObject({ outcomes: [
        held(week.key, 'dependency-blocked'), success(anotherDay.key), { key: day.key, status: 'stale' },
      ] });
    },
  );

  it('rejects a replay with an old source revision even when current reads agree', async () => {
    const result = await runLocalRecalculationCandidates(input(), {
      readCurrent: async (node) => evidence(node),
      calculate: async (node) => {
        const facts = computed(node);
        if (node.key !== day.key) return facts;
        return { ...facts, candidate: { ...facts.candidate, snapshot: {
          ...facts.candidate.snapshot,
          evidence: [{ key: 'source', kind: 'complete', revision: 'previous-source' }],
        } } };
      },
    });
    expect(result).toMatchObject({ outcomes: [
      held(week.key, 'dependency-blocked'), success(anotherDay.key), { key: day.key, status: 'stale' },
    ] });
  });

  it('rejects a stale predecessor receipt before calculating a dependent period', async () => {
    const calls: string[] = [];
    const result = await runLocalRecalculationCandidates(input(), {
      readCurrent: async (node) => {
        const facts = evidence(node);
        if (node.key !== week.key) return facts;
        return { ...facts, current: {
          ...facts.current, evidence: [
            facts.current.evidence[0], { key: day.key, kind: 'complete', revision: 'old-day-output' },
          ],
        } };
      },
      calculate: async (node) => { calls.push(node.key); return computed(node); },
    });
    expect(calls).not.toContain(week.key);
    expect(result).toMatchObject({ outcomes: [
      { key: week.key, status: 'stale' }, success(anotherDay.key), success(day.key),
    ] });
  });

  it('requires current evidence even for unaffected, unrecomputed prerequisites', async () => {
    const later = { ...week, span: { startSecond: 60, endSecond: 600 } };
    const calls: string[] = [];
    const result = await runLocalRecalculationCandidates({
      ...input(), catalog: { coverage: 'attested', nodes: [day, later] },
      changes: [{ kind: 'attributed', workId: 'later-work', before: null, after: { subject: staff, span: later.span } }],
    }, {
      readCurrent: async (node) => {
        calls.push(node.key);
        const facts = evidence(node);
        return { ...facts, current: {
          ...facts.current, requiredKeys: ['source'], evidence: [facts.current.evidence[0]],
        } };
      },
      calculate: async () => { throw new Error('must not calculate'); },
    });
    expect(calls).toEqual([later.key]);
    expect(result).toMatchObject({ outcomes: [held(later.key, 'coverage-unproved')] });
  });

  it.each(['missing', 'read-failed', 'scope-unavailable'] as const)(
    'keeps %s and proven results distinct for separate workers',
    async (kind) => {
      const result = await runLocalRecalculationCandidates(input(), {
        readCurrent: async (node) => {
          const facts = evidence(node);
          if (node.key !== day.key) return facts;
          return { ...facts, current: { ...facts.current, evidence: [{ key: 'source', kind }] } };
        },
        calculate: async (node) => computed(node),
      });
      expect(result).toMatchObject({ outcomes: [
        held(week.key, 'dependency-blocked'), success(anotherDay.key), held(day.key, kind),
      ] });
    },
  );

  it.each(['missing', 'contradictory', 'read-failed', 'scope-unavailable'] as const)(
    'preserves %s from the computed candidate even when current evidence is complete',
    async (kind) => {
      const result = await runLocalRecalculationCandidates(input(), {
        readCurrent: async (node) => evidence(node),
        calculate: async (node) => {
          const facts = computed(node);
          if (node.key !== day.key) return facts;
          const { candidate } = facts;
          return {
            ...facts,
            candidate: {
              ...candidate,
              snapshot: { ...candidate.snapshot, evidence: [{ key: 'source', kind }] },
            },
          };
        },
      });
      expect(result).toMatchObject({ outcomes: [
        held(week.key, 'dependency-blocked'), success(anotherDay.key), held(day.key, kind),
      ] });
    },
  );

  it('holds provider failures and mismatched scope without handing off the candidate', async () => {
    for (const scenario of ['read-failed', 'scope-unavailable'] as const) {
      const result = await runLocalRecalculationCandidates(input(), {
        readCurrent: async (node) => {
          if (node.key !== day.key) return evidence(node);
          if (scenario === 'read-failed') throw new Error('internal read failure');
          return { ...evidence(node), target: { ...node, subject: independent } };
        },
        calculate: async (node) => computed(node),
      });
      expect(result).toMatchObject({ outcomes: [
        held(week.key, 'dependency-blocked'), success(anotherDay.key), held(day.key, scenario),
      ] });
    }
  });

  it('does not let a reader rewrite the target scope after admission', async () => {
    const localDay = { ...day, subject: { ...day.subject } };
    const result = await runLocalRecalculationCandidates({
      admissionMode: 'formal', catalog: { nodes: [localDay], coverage: 'attested' }, changes: [change(localDay)],
    }, {
      readCurrent: async (node) => {
        Object.assign(node.subject, { organizationId: 'another-synthetic-office' });
        return evidence(node);
      },
      calculate: async () => { throw new Error('must not run'); },
    });
    expect(result).toMatchObject({ outcomes: [held(day.key, 'scope-unavailable')] });
    expect(localDay.subject.organizationId).toBe(day.subject.organizationId);
  });

  it('holds computed facts from another scope even with the same key and versions', async () => {
    const result = await runLocalRecalculationCandidates(input(), {
      readCurrent: async (node) => evidence(node),
      calculate: async (node) => ({
        ...computed(node), target: node.key === day.key ? { ...node, subject: independent } : node,
      }),
    });
    expect(result).toMatchObject({ outcomes: [
      held(week.key, 'dependency-blocked'), success(anotherDay.key), held(day.key, 'scope-unavailable'),
    ] });
  });

  it('rechecks stop before returning a candidate and leaves unrelated work to its own read', async () => {
    let stopped = false;
    const result = await runLocalRecalculationCandidates(input(), {
      readCurrent: async (node) => ({
        ...evidence(node), mode: node.key === day.key && stopped ? 'emergency-stop' : 'formal',
      }),
      calculate: async (node) => {
        if (node.key === day.key) stopped = true;
        return computed(node);
      },
    });
    expect(result).toMatchObject({ outcomes: [
      held(week.key, 'dependency-blocked'), success(anotherDay.key), held(day.key, 'mode-blocked'),
    ] });
  });

  it('never promotes a comparison-only prerequisite into formal dependent work', async () => {
    const result = await runLocalRecalculationCandidates(input(), {
      readCurrent: async (node) => evidence(node),
      calculate: async (node) => ({
        target: node, candidate: { ...computed(node).candidate, purpose: node.key === day.key ? 'comparison' : 'formal' },
      }),
    });
    expect(result).toMatchObject({ outcomes: [
      held(week.key, 'dependency-blocked'), success(anotherDay.key), { key: day.key, status: 'comparison-only' },
    ] });

    const comparisons = await runLocalRecalculationCandidates({ ...input(), admissionMode: 'comparison' }, {
      readCurrent: async (node) => ({ ...evidence(node), mode: 'comparison' }),
      calculate: async (node) => computed(node),
    });
    expect(comparisons).toMatchObject({ outcomes:
      [week.key, anotherDay.key, day.key].map((key) => ({ key, status: 'comparison-only' })),
    });
  });

  it('distinguishes an unfinished calculation from errors and never lets a dependent advance', async () => {
    const result = await runLocalRecalculationCandidates(input(), {
      readCurrent: async (node) => evidence(node),
      calculate: async (node) => ({
        target: node, candidate: { ...computed(node).candidate, status: node.key === day.key ? 'running' : 'complete' },
      }),
    });
    expect(result).toMatchObject({ outcomes: [
      held(week.key, 'dependency-blocked'), success(anotherDay.key), held(day.key, 'recalculation-in-progress'),
    ] });
  });

  it('isolates a local cycle but holds all enumerated targets for unknown attribution without a scope', async () => {
    const cyclic = { ...input(), catalog: {
      coverage: 'attested' as const, nodes: [week, { ...day, dependsOn: [week.key] }, anotherDay],
    } };
    const ports: Ports = { readCurrent: async (node) => evidence(node), calculate: async (node) => computed(node) };
    await expect(runLocalRecalculationCandidates(cyclic, ports)).resolves.toMatchObject({
      impactCoverage: 'reconciliation-required',
      outcomes: [held(week.key, 'impact-unproved'), success(anotherDay.key), held(day.key, 'impact-unproved')],
    });

    const unscoped = { ...input(), changes: [
      ...input().changes,
      { kind: 'unresolved-attribution', workId: 'unknown-worker', possibleSubjects: [] } as const,
    ] };
    const forbidden = async () => { throw new Error('must not run'); };
    await expect(runLocalRecalculationCandidates(unscoped, { readCurrent: forbidden, calculate: forbidden }))
      .resolves.toMatchObject({
        impactCoverage: 'reconciliation-required',
        outcomes: [week.key, anotherDay.key, day.key].map((key) => held(key, 'impact-unproved')),
      });
  });
});
