import { describe, expect, it, vi } from 'vitest';
import {
  checkAttendanceReadAccess,
  type AttendanceReadSelection,
  type ResolveAttendanceReadEvidence,
} from './readAccess';

const ordinary = {
  actorKey: 'staff-a',
  scopeKey: 'office-a/current/detail/worker-b',
  channel: 'web',
  capability: 'view-detail',
  projection: 'current',
} as const satisfies AttendanceReadSelection;

type Evidence = NonNullable<Awaited<ReturnType<ResolveAttendanceReadEvidence>>>;

function evidence(selection: AttendanceReadSelection = ordinary, change: Partial<Evidence> = {}): Evidence {
  return {
    selection,
    mode: 'formal',
    modeVersion: 3,
    resultVersion: 12,
    actor: { active: true, officeMembership: true, grants: [selection.capability] },
    target: { tenantMatches: true, sameOffice: true, isSelf: false },
    ...change,
  };
}

const unavailable = { status: 'unavailable' };
const localPass = { status: 'policy-passes', projection: 'existing-scope' };

describe('#285 read-only attendance entry point, not connected to an application route', () => {
  it('defaults OFF without a resolver, without even inspecting selection', async () => {
    const unused = {
      ...ordinary,
      get scopeKey(): never {
        throw new Error('selection should not be used');
      },
    };
    await expect(checkAttendanceReadAccess(unused)).resolves.toEqual(unavailable);
  });

  it('treats missing state, missing evidence and resolver rejection as unavailable', async () => {
    await expect(checkAttendanceReadAccess(ordinary, async () => null)).resolves.toEqual(unavailable);
    await expect(checkAttendanceReadAccess(ordinary, async () => evidence(ordinary, { mode: undefined }))).resolves.toEqual(unavailable);
    const resolver = vi.fn<ResolveAttendanceReadEvidence>().mockRejectedValue(new Error('internal source error'));
    await expect(checkAttendanceReadAccess(ordinary, resolver)).resolves.toEqual(unavailable);
    expect(resolver).toHaveBeenCalledExactlyOnceWith(ordinary);
  });

  it.each(['web', 'api', 'mcp'] as const)('uses the same explicit, per-operation facts in %s', async (channel) => {
    const selection = { ...ordinary, channel };
    const resolver = vi.fn<ResolveAttendanceReadEvidence>(async (read) => evidence(read));
    await expect(checkAttendanceReadAccess(selection, resolver)).resolves.toEqual(localPass);
    expect(resolver).toHaveBeenCalledExactlyOnceWith(selection);
  });

  it('requires the resolver to attest the exact selected actor, scope, channel, capability and projection', async () => {
    const changes: ReadonlyArray<Partial<AttendanceReadSelection>> = [
      { actorKey: 'staff-b' },
      { scopeKey: 'office-b/current/detail/worker-b' },
      { channel: 'mcp' },
      { capability: 'view-own' },
      { projection: 'historical' },
    ];
    for (const change of changes) {
      const resolved = evidence({ ...ordinary, ...change });
      await expect(checkAttendanceReadAccess(ordinary, async () => resolved)).resolves.toEqual(unavailable);
    }
  });

  it('does not pass feature flags or grants from the selection to the authority', async () => {
    const extra = {
      ...ordinary,
      mode: 'formal',
      grants: ['view-detail'],
    } as const;
    const resolver = vi.fn<ResolveAttendanceReadEvidence>(async (read) => evidence(read, { mode: 'off' }));
    await expect(checkAttendanceReadAccess(extra, resolver)).resolves.toEqual(unavailable);
    expect(resolver.mock.calls).toEqual([[ordinary]]);
  });

  it('declines an invalid or out-of-scope selection before resolving evidence', async () => {
    const resolver = vi.fn<ResolveAttendanceReadEvidence>(async (read) => evidence(read));
    await expect(checkAttendanceReadAccess({ ...ordinary, scopeKey: ' ' }, resolver)).resolves.toEqual(unavailable);
    for (const invalid of [
      { ...ordinary, actorKey: '' },
      { ...ordinary, channel: 'job' },
      { ...ordinary, capability: 'approve' },
      { ...ordinary, projection: undefined },
    ]) {
      await expect(checkAttendanceReadAccess(invalid as AttendanceReadSelection, resolver)).resolves.toEqual(unavailable);
    }
    expect(resolver).not.toHaveBeenCalled();
  });

  it('rereads on each invocation and independently denies revoked access or emergency stop', async () => {
    const trusted = evidence();
    const resolver = vi.fn<ResolveAttendanceReadEvidence>()
      .mockResolvedValueOnce(trusted)
      .mockResolvedValueOnce({ ...trusted, actor: { ...trusted.actor, grants: [] } })
      .mockResolvedValueOnce({ ...trusted, mode: 'emergency-stop', modeVersion: 4 });
    await expect(checkAttendanceReadAccess(ordinary, resolver)).resolves.toEqual(localPass);
    await expect(checkAttendanceReadAccess(ordinary, resolver)).resolves.toEqual(unavailable);
    await expect(checkAttendanceReadAccess(ordinary, resolver)).resolves.toEqual(unavailable);
    expect(resolver).toHaveBeenCalledTimes(3);
  });

  it('keeps read-only historical access separate from comparison and current reads', async () => {
    const historical = { ...ordinary, projection: 'historical', scopeKey: 'office-a/history/worker-b' } as const;
    const comparison = { ...ordinary, projection: 'comparison', scopeKey: 'office-a/comparison/worker-b' } as const;
    const stopped: ResolveAttendanceReadEvidence = async (selection) => evidence(selection, { mode: 'normal-stop' });
    const compare: ResolveAttendanceReadEvidence = async (selection) => evidence(selection, { mode: 'comparison' });
    await expect(checkAttendanceReadAccess(historical, stopped)).resolves.toEqual(localPass);
    await expect(checkAttendanceReadAccess(ordinary, stopped)).resolves.toEqual(unavailable);
    await expect(checkAttendanceReadAccess(comparison, compare)).resolves.toEqual(localPass);
    await expect(checkAttendanceReadAccess(historical, compare)).resolves.toEqual(unavailable);
    await expect(checkAttendanceReadAccess(ordinary, compare)).resolves.toEqual(unavailable);
  });

  it('only returns a minimal totals projection for explicit matching employer scope', async () => {
    const aggregate = {
      ...ordinary,
      scopeKey: 'office-a/verified-employer/totals',
      capability: 'view-employer-total',
    } as const;
    const officeFacts = { tenantMatches: true, sameOffice: false, isSelf: false } as const;
    const verified = {
      ...officeFacts, employerLinkVerified: true, aggregateScopeGranted: true, aggregateProjection: 'minimum-totals',
      disclosure: { resultVersion: 12, minimumGroupSize: 3, fixedSelection: true, history: 'complete-all-channels',
        current: { releaseKey: 'fixed', members: ['a','b','c'] }, previous: [] },
    } as const;
    await expect(checkAttendanceReadAccess(aggregate, async () => evidence(aggregate, { target: verified }))).resolves.toEqual({
      status: 'policy-passes', projection: 'minimum-totals',
    });
    await expect(checkAttendanceReadAccess(ordinary, async () => evidence(ordinary, { target: verified }))).resolves.toEqual(unavailable);
    for (const change of [{ aggregateScopeGranted: false }, { tenantMatches: false }, { aggregateProjection: 'contains-detail' }] as const) {
      await expect(checkAttendanceReadAccess(aggregate, async () => evidence(aggregate, { target: { ...verified, ...change } }))).resolves.toEqual(unavailable);
    }
  });

  it('holds when authoritative state versions are not valid', async () => {
    for (const version of [-1, Number.NaN, Infinity, 0.25, Number.MAX_SAFE_INTEGER + 1]) {
      await expect(checkAttendanceReadAccess(ordinary, async () => evidence(ordinary, { modeVersion: version })))
        .resolves.toEqual(unavailable);
      await expect(checkAttendanceReadAccess(ordinary, async () => evidence(ordinary, { resultVersion: version })))
        .resolves.toEqual(unavailable);
    }
  });
});

describe.each(['web', 'api', 'mcp'] as const)('A07/A08/A27 %s aggregate read', channel => {
  const selection = { ...ordinary, scopeKey: 'approved-total', channel, capability: 'view-employer-total' } as const;
  const current = { releaseKey: 'pinned', members: ['a', 'b', 'c'] };
  const proof = { resultVersion: 12, minimumGroupSize: 3, fixedSelection: true, history: 'complete-all-channels',
    current, previous: [{ ...current, members: ['c','a','b'] }] } as const;
  type Disclosure = NonNullable<Evidence['target']['disclosure']>;
  const read = (disclosure?: Disclosure) => checkAttendanceReadAccess(selection, async () => evidence(selection, {
    target: { sameOffice: false, tenantMatches: true, isSelf: false, employerLinkVerified: true,
      aggregateScopeGranted: true, aggregateProjection: 'minimum-totals', disclosure },
  }));
  it('admits a pinned replay without returning members and rejects differing cuts across channels', async () => {
    await expect(read(proof)).resolves.toStrictEqual({ status: 'policy-passes', projection: 'minimum-totals' });
    await expect(read()).resolves.toStrictEqual(unavailable);
    for (const change of [{ fixedSelection: false }, { history: 'unknown' }, { resultVersion: 11 },
      { minimumGroupSize: 1 }, { current: { ...current, members: ['a', 'b'] } },
      { current: { ...current, members: ['a', 'a', 'b'] } },
      { previous: [{ ...current, members: ['a','b','d'] }] },
      { previous: [{ ...current, releaseKey: 'another-measure' }] },
      { previous: [{ releaseKey: 'other-channel', members: ['a','b','c','d'] }] },
    ] as const) await expect(read({ ...proof, ...change })).resolves.toStrictEqual(unavailable);
  });
});

it('binds a worker-day total to the exact scoped Web comparison and refuses alternate channels or history', async () => {
  const id = (n: number) => '15100000-0000-4000-8000-' + String(n).padStart(12, '0');
  const scope = { organizationId: id(1), employerId: id(2), staffId: id(3), date: '2026-12-14' };
  const request = { actorKey: id(9), scopeKey: JSON.stringify(scope), channel: 'web',
    projection: 'comparison', capability: 'view-employer-total' } as const;
  const workerTotal = { actorId: id(9), scope, grantVersion: 4, resultVersion: 12 };
  const check = (selection: AttendanceReadSelection, proof: unknown) => checkAttendanceReadAccess(selection,
    async () => evidence(selection, { mode: 'comparison', grantVersion: 4, workerTotal: proof,
      target: { tenantMatches: true, sameOffice: false, isSelf: false, employerLinkVerified: true,
        aggregateScopeGranted: true, aggregateProjection: 'minimum-totals' } }));
  await expect(check(request, workerTotal)).resolves.toEqual({ status: 'policy-passes', projection: 'minimum-totals' });
  for (const change of [{ channel: 'api' }, { channel: 'mcp' }, { projection: 'historical' },
    { actorKey: id(7) }, { scopeKey: JSON.stringify({ ...scope, date: '2026-12-15' }) }] as const)
    await expect(check({ ...request, ...change }, workerTotal)).resolves.toEqual(unavailable);
  for (const proof of [null, undefined, { ...workerTotal, grantVersion: 3 }, { ...workerTotal, resultVersion: 15 },
    { ...workerTotal, scope: { ...scope, staffId: id(10) } }, { ...workerTotal, filters: [] }])
    await expect(check(request, proof)).resolves.toEqual(unavailable);
});
