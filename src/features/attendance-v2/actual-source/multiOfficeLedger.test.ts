import { mkdtempSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveActualSourceEvidence } from './resolveActualSourceEvidence';
import { readMultiOfficeTotal, refreshMultiOfficeDay, type MultiOfficeBoundary } from './multiOfficeLedger';

type TxOf<T> = T extends MultiOfficeBoundary<infer U> ? U : never;
type Tx = TxOf<Parameters<typeof refreshMultiOfficeDay>[1]> & TxOf<Parameters<typeof readMultiOfficeTotal>[1]>;
type Row = NonNullable<Awaited<ReturnType<Tx['latest']>>>;
const id = (n: number) => '15100000-0000-4000-8000-' + String(n).padStart(12, '0');
const target = { organizationId: id(1), employerId: id(2), staffId: id(3), date: '2026-12-14' };
const midnight = Date.parse(target.date + 'T00:00:00+09:00') / 1000;
const denied = { status: 'unavailable' };
const directories: string[] = [];
afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(n: number, from: number, until: number, revision = '1') {
  const organizationId = id(n);
  const identityScope = { ...target, organizationId, assignmentId: id(n + 10),
    employmentContractId: id(4), payrollContractId: id(5) };
  const stamp = (key: number) => ({ id: id(key), version: key, from: '2026-01-01', until: null,
    registeredAt: '2026-01-01T00:00:00.000Z', approvedAt: '2026-01-02T00:00:00.000Z' });
  const identity = { scope: identityScope, actorId: id(9), authorizationDate: target.date, personId: id(8),
    employer: stamp(2), staff: stamp(3), employment: stamp(4), payroll: stamp(5), assignment: stamp(n + 10),
    account: stamp(7), legacyStaffId: id(n + 20), actorAuthorityVersion: 1, incidentVersion: null };
  const scope = { organization: organizationId, employer: target.employerId, worker: target.staffId, work: id(n + 30) };
  const selection = { scope, selectedSource: 'manual' as const, ruleRevision: 'manual-rule',
    resolutionContextRevision: 'context', evidenceSnapshotRevision: 'snapshot-' + revision };
  const request = { ...selection, candidateRevision: 'candidate-' + revision };
  const read = { ...selection, state: 'observed' as const, coverage: 'complete' as const,
    facts: [{ scope, kind: 'manual' as const, id: id(n + 40), revision, evidence: [{ state: 'confirmed' as const,
      startSecond: midnight + from * 3600, endSecond: midnight + until * 3600 }] }] };
  const permit = { office: id(n + 50), bindingVersion: 1, identityScope };
  const binding = { office: permit.office, assignmentRevision: String(n + 10), employmentRevision: '4' };
  const result = resolveActualSourceEvidence(true, request, read);
  if (result.state !== 'review_candidate') throw new Error('fixture');
  const approval = { ...binding, state: 'approved' as const, assignmentId: identityScope.assignmentId, bindingVersion: 1,
    workDate: target.date, approvalRevision: 'approved-' + revision, evidenceSnapshotRevision: selection.evidenceSnapshotRevision,
    candidate: result.candidate };
  return { permit, identity, assignment: { ...permit, ...binding, request }, actual: { ...binding, read }, approval };
}

// Synthetic-only append journal. Each committed file contains the audit and optional
// snapshot. Reopen from disk on every transaction. Never load an application session.
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cr288-'));
  directories.push(dir);
  type Entry = { event: string; row: Row | null };
  const journal = (): Entry[] => readdirSync(dir).sort().map(file => JSON.parse(readFileSync(join(dir, file), 'utf8')));
  const state = { enabled: true, generation: 1, grant: 1, allowRead: true, current: true, audit: true,
    assigned: [fixture(1, 8, 13), fixture(6, 14, 18)], extra: {}, conflict: false };
  const permits = structuredClone(state.assigned.map(f => f.permit));
  const get = (office: string) => state.assigned.find(f => f.permit.office === office)!;
  const actual = vi.fn<Tx['actual']>(async o => get(o.office).actual);
  const identity = vi.fn<Tx['identity']>(async o => get(o.office).identity);
  const authority = vi.fn<Tx['authority']>(async (_, operation) => ({
    scope: target, operation, mode: 'comparison', modeVersion: 1, resultVersion: state.generation,
    actorId: id(9), sessionVersion: 1, grantVersion: state.grant, authorizationDate: target.date, current: state.current,
    actor: { active: true, officeMembership: true, grants: ['recalculate', 'view-employer-total'] },
    target: { tenantMatches: true, sameOffice: operation === 'recalculate', isSelf: false, employerLinkVerified: true,
      aggregateScopeGranted: state.allowRead, aggregateProjection: 'minimum-totals' },
    workerTotal: operation === 'view-employer-total' ? { actorId: id(9), scope: target,
      grantVersion: state.grant, resultVersion: state.generation } : undefined,
    authorizedAssignments: operation === 'recalculate' ? permits : undefined,
  }));
  const boundary: MultiOfficeBoundary<Tx> = {
    enabled: () => state.enabled,
    async transaction(_, run) {
      const history = journal();
      const latest = history.filter(e => e.row).at(-1)?.row ?? null;
      const entry: Entry = { event: '', row: null };
      const result = await run({
        now: () => new Date('2026-12-14T03:00:00Z'),
        authority, identity, actual,
        roster: async () => ({ worker: target.staffId, employer: target.employerId, workDate: target.date,
          ruleRevision: 'rule', dailyLimitSeconds: 28800, coverage: 'complete', resultVersion: state.generation,
          offices: state.assigned.map(f => f.assignment) }),
        approval: async o => get(o.office).approval,
        latest: async () => entry.row ?? latest,
        appendIfCurrent: async (access, prior, row) => {
          if (state.conflict || prior !== (latest?.resultVersion ?? null) || access.resultVersion !== state.generation) return false;
          entry.row = structuredClone(row);
          return true;
        },
        minimumTotals: async () => latest && ({ scope: latest.scope, resultVersion: latest.resultVersion,
          modeVersion: latest.modeVersion, workedSeconds: latest.comparison.workedSeconds,
          dailyExcessSeconds: latest.comparison.dailyExcessSeconds, ...state.extra }),
        audit: async (_, event) => { entry.event = event; return state.audit; },
      });
      writeFileSync(join(dir, String(history.length).padStart(8, '0')), JSON.stringify(entry), { flag: 'wx', mode: 0o600 });
      return result;
    },
  };
  return { state, journal, actual, identity, authority, permits,
    refresh: () => refreshMultiOfficeDay(target, boundary), read: () => readMultiOfficeTotal(target, boundary) };
}

describe('#288 authorized multi-office comparison', () => {
  it('retains A03, holds during correction, appends A19 after approval and discloses only totals', async () => {
    const { state, journal, actual, refresh, read } = setup();
    expect(await refresh()).toEqual({ status: 'comparison-only' });
    const original = journal()[0];
    expect(original.row?.approvals[1].approvalRevision).toBe('approved-1');
    expect(original.row?.comparison.offices[1].candidate.selectedFacts[0].revision).toBe('1');
    state.assigned.reverse();
    expect(await refresh()).toEqual({ status: 'comparison-only' });
    actual.mockClear();
    expect(await read()).toEqual({ status: 'comparison-only', workedSeconds: 32400, dailyExcessSeconds: 3600 });
    expect(actual).not.toHaveBeenCalled();
    state.generation++;
    const correction = fixture(6, 11, 16, '2');
    state.assigned[0] = { ...correction, approval: state.assigned[0].approval };
    expect(await refresh()).toEqual(denied);
    expect(await read()).toEqual(denied);
    state.assigned[0] = correction;
    expect(await refresh()).toEqual({ status: 'comparison-only' });
    expect(await read()).toEqual({ status: 'comparison-only', workedSeconds: 28800, dailyExcessSeconds: 0 });
    expect(journal().map(e => e.event)).toEqual(['append', 'replay', 'read-total', 'append', 'read-total']);
    expect(journal()[0]).toEqual(original);
    expect(journal()[3].row?.comparison.allocation).toBe('held');
    expect(journal()[3].row?.approvals[1].approvalRevision).toBe('approved-2');
  });

  it('rejects an unauthorized office before fetching any identity or actual', async () => {
    const { permits, identity, actual, refresh } = setup();
    permits[1].bindingVersion++;
    expect(await refresh()).toEqual(denied);
    expect(identity).not.toHaveBeenCalled();
    expect(actual).not.toHaveBeenCalled();
  });

  it('requires one person and the same independent identity receipts across both reads', async () => {
    const { state, refresh, identity, journal } = setup();
    identity.mockResolvedValueOnce({ ...state.assigned[0].identity, actorAuthorityVersion: 2 });
    expect(await refresh()).toEqual(denied);
    state.assigned[1].identity.personId = id(99);
    expect(await refresh()).toEqual(denied);
    expect(journal()).toEqual([]);
  });

  it('blocks changed evidence under the same approval or generation', async () => {
    const { state, refresh, journal } = setup();
    await refresh();
    state.assigned[1] = fixture(6, 11, 16, '2');
    expect(await refresh()).toEqual(denied);
    state.generation++;
    state.assigned[1].approval.approvalRevision = 'approved-1';
    expect(await refresh()).toEqual(denied);
    state.assigned[1].approval.approvalRevision = 'approved-2';
    state.assigned[1].actual.read.facts[0].evidence[0].startSecond++;
    expect(await refresh()).toEqual(denied);
    expect(journal()).toHaveLength(1);
  });

  it('rechecks grants after the append and before returning a total, rolling back on failure', async () => {
    const { state, refresh, read, authority, journal } = setup();
    const resolve = authority.getMockImplementation()!;
    authority.mockImplementation(async (...args) => {
      if (authority.mock.calls.length === 4) state.grant++;
      return resolve(...args);
    });
    expect(await refresh()).toEqual(denied);
    expect(journal()).toEqual([]);
    expect(await refresh()).toEqual({ status: 'comparison-only' });
    authority.mockImplementation(async (...args) => { state.grant++; return resolve(...args); });
    expect(await read()).toEqual(denied);
    expect(journal()).toHaveLength(1);
  });

  it('requires the aggregate grant, current head and audit even when a prior result exists', async () => {
    const { state, refresh, read, journal } = setup();
    await refresh();
    state.allowRead = false;
    expect(await read()).toEqual(denied);
    state.allowRead = true;
    state.current = false;
    expect(await read()).toEqual(denied);
    state.current = true;
    state.audit = false;
    expect(await read()).toEqual(denied);
    state.generation++;
    expect(await refresh()).toEqual(denied);
    expect(journal()).toHaveLength(1);
  });

  it('requires the current worker-specific total receipt before disclosing any amount', async () => {
    const { refresh, read, authority } = setup();
    await refresh();
    const original = await authority(target, 'view-employer-total');
    if (!original?.workerTotal) throw Error();
    for (const workerTotal of [undefined, { ...original.workerTotal, actorId: id(77) },
      { ...original.workerTotal, scope: { ...target, staffId: id(77) } },
      { ...original.workerTotal, grantVersion: 77 }, { ...original.workerTotal, resultVersion: 77 }]) {
      authority.mockResolvedValueOnce({ ...original, workerTotal });
      expect(await read()).toEqual(denied);
    }
  });

  it('stays off and suppresses internal errors', async () => {
    const { state, refresh, read, authority, actual } = setup();
    state.enabled = false;
    expect(await refresh()).toEqual(denied);
    expect(await read()).toEqual(denied);
    expect(authority).not.toHaveBeenCalled();
    state.enabled = true;
    actual.mockRejectedValueOnce(new Error('private'));
    expect(await refresh()).toEqual(denied);
  });

  it('refuses detail fields, an unrelated worker, or a stale mode in the minimum projection', async () => {
    const { state, refresh, read, journal } = setup();
    await refresh();
    for (const extra of [{ offices: [] }, { scope: { ...target, staffId: id(90) } }, { modeVersion: 2 }]) {
      state.extra = extra;
      expect(await read()).toEqual(denied);
    }
    expect(journal()).toHaveLength(1);
  });

  it('does not read actuals for a mismatched worker or expired second assignment', async () => {
    const { state, refresh, actual } = setup();
    const other = state.assigned[1];
    Object.assign(other.identity.assignment, { until: target.date });
    expect(await refresh()).toEqual(denied);
    other.identity.assignment = fixture(6, 14, 18).identity.assignment;
    other.assignment.request.scope.worker = id(70);
    expect(await refresh()).toEqual(denied);
    expect(actual).not.toHaveBeenCalled();
  });

  it('does not publish a competing write or a correction observed between reads', async () => {
    const { refresh, state, journal, actual } = setup();
    state.conflict = true;
    expect(await refresh()).toEqual(denied);
    state.conflict = false;
    actual.mockClear();
    actual.mockImplementation(async o => {
      if (actual.mock.calls.length === 2) state.assigned[0] = fixture(1, 8, 12, '2');
      return state.assigned.find(f => f.permit.office === o.office)!.actual;
    });
    expect(await refresh()).toEqual(denied);
    expect(journal()).toEqual([]);
  });
});
