import { describe, expect, it } from 'vitest';

import { calculateLeaveBalanceAt } from './leaveBalance';

type Scope = Parameters<typeof calculateLeaveBalanceAt>[1];
type Snapshot = Parameters<typeof calculateLeaveBalanceAt>[2];
type Movement = Snapshot['movements'][number];

const scope: Scope = {
  employerId: 'employer-fixture', workerId: 'staff-fixture', leaveTypeId: 'annual-fixture',
  leaveKind: 'statutory', unit: 'half_day', policyRevision: 'policy-1', ledgerRevision: 'ledger-1',
};
const ready: Snapshot = {
  scope, coverage: { state: 'complete', fromJst: '2027-01-01', throughJst: '2027-12-31' },
  grants: [{ id: 'lot-1', evidenceRef: 'grant-approval-1', availableFromJst: '2027-01-01', units: 10,
    expiry: { kind: 'expires', unavailableFromJst: '2027-04-01' } }],
  movements: [],
};
const use = {
  kind: 'approved_usage', id: 'use-1', evidenceRef: 'adjudicated-use-1',
  sequence: 1, effectiveDateJst: '2027-02-01', applicationId: 'request-1', approvalRevision: 'approval-1',
  allocations: [{ grantId: 'lot-1', units: 2 }],
} satisfies Movement;
const cancel = {
  kind: 'cancel_usage', id: 'cancel-1', evidenceRef: 'adjudicated-cancel-1',
  sequence: 2, effectiveDateJst: '2027-02-02', usageId: 'use-1', expectedApprovalRevision: 'approval-1',
} satisfies Movement;
const at = (jst: string) => Date.parse(jst + 'T00:00:00+09:00');
const balance = (value: Snapshot, day = '2027-02-15', expected = scope) => calculateLeaveBalanceAt(at(day), expected, value);

describe('leave balance (#299, only supplied adjudicated evidence)', () => {
  it('implements the balance portion of X07 without double-debiting an approval replay', () => {
    expect(balance(ready)).toMatchObject({ status: 'calculated', availableUnits: 10, unit: 'half_day' });
    const approved = { ...ready, movements: [use, { ...use }] };
    expect(balance(approved)).toEqual({
      status: 'calculated', asOfDateJst: '2027-02-15', availableUnits: 8, expiredUnusedUnits: 0,
      nextExpiry: { unavailableFromJst: '2027-04-01', remainingUnits: 8 },
      ledgerRevision: 'ledger-1', policyRevision: 'policy-1', unit: 'half_day', appliedMovementIds: ['use-1'],
    });
  });

  it('keeps the previous approval version while applying an explicit cancellation and replacement', () => {
    const baseline = { ...ready, movements: [use] };
    const nextScope = { ...scope, ledgerRevision: 'ledger-2' };
    const replacement = {
      ...use, id: 'use-2', evidenceRef: 'adjudicated-use-2', sequence: 3,
      approvalRevision: 'approval-2', effectiveDateJst: cancel.effectiveDateJst, allocations: [{ grantId: 'lot-1', units: 1 }],
    };
    const corrected = { ...ready, scope: nextScope, movements: [replacement, cancel, use] };
    expect(balance(baseline)).toMatchObject({ status: 'calculated', availableUnits: 8, ledgerRevision: 'ledger-1' });
    expect(balance(corrected)).toMatchObject({ status: 'held', reason: 'stale_scope' });
    expect(balance(corrected, '2027-02-15', nextScope)).toMatchObject({
      status: 'calculated', availableUnits: 9, ledgerRevision: 'ledger-2',
      appliedMovementIds: ['use-1', 'cancel-1', 'use-2'],
    });
    expect(balance(corrected, '2027-02-01', nextScope)).toMatchObject({
      status: 'calculated', availableUnits: 8, appliedMovementIds: ['use-1'],
    });
  });

  it('changes lot availability exactly at the JST boundary, independently of machine time zone', () => {
    const active = calculateLeaveBalanceAt(Date.parse('2027-03-31T14:59:59.999Z'), scope, ready);
    const expired = calculateLeaveBalanceAt(Date.parse('2027-03-31T15:00:00.000Z'), scope, ready);
    expect(active).toMatchObject({ status: 'calculated', asOfDateJst: '2027-03-31', availableUnits: 10, expiredUnusedUnits: 0 });
    expect(expired).toMatchObject({ status: 'calculated', asOfDateJst: '2027-04-01', availableUnits: 0, expiredUnusedUnits: 10 });
  });

  it('restores only the original lot after expiry and does not resurrect expired spendable leave', () => {
    expect(balance({ ...ready, movements: [use, { ...cancel, effectiveDateJst: '2027-04-02' }] }, '2027-04-03'))
      .toMatchObject({ status: 'calculated', availableUnits: 0, expiredUnusedUnits: 10, appliedMovementIds: ['use-1', 'cancel-1'] });
  });

  it('keeps known zero separate from an incomplete, future or too-early projection', () => {
    expect(balance({ ...ready, grants: [] })).toMatchObject({ status: 'calculated', availableUnits: 0 });
    const held = [
      balance({ ...ready, coverage: { state: 'incomplete' } }),
      balance(ready, '2028-01-01'),
      balance(ready, '2026-12-31'),
    ];
    for (const row of held) {
      expect(row).toMatchObject({ status: 'held', reason: 'incomplete_ledger' });
      expect(row).not.toHaveProperty('availableUnits');
    }
    expect(calculateLeaveBalanceAt(Number.NaN, scope, ready)).toEqual({
      status: 'held', asOfDateJst: null, reason: 'invalid_instant',
    });
  });

  it('holds gross grants whose prior usage period is outside the declared coverage', () => {
    const lateCoverage = {
      ...ready, coverage: { state: 'complete', fromJst: '2027-02-01', throughJst: '2027-12-31' },
      movements: [use],
    } satisfies Snapshot;
    const result = balance(lateCoverage);
    expect(result).toEqual({ status: 'held', reason: 'incomplete_ledger', asOfDateJst: '2027-02-15' });
    expect(result).not.toHaveProperty('availableUnits');

    // A grant starting at the coverage boundary is in scope from its first spendable day.
    const covered = {
      ...lateCoverage, grants: [{ ...ready.grants[0], availableFromJst: '2027-02-01' }],
    };
    expect(balance(covered)).toMatchObject({ status: 'calculated', availableUnits: 8, appliedMovementIds: ['use-1'] });
  });

  it('never mixes statutory/custom, worker/employer, version, or half-day/minute scope', () => {
    const variants: Scope[] = [
      { ...scope, workerId: 'staff-other' }, { ...scope, employerId: 'employer-other' },
      { ...scope, leaveKind: 'custom' }, { ...scope, leaveTypeId: 'other-kind' },
      { ...scope, unit: 'minute' }, { ...scope, policyRevision: 'policy-0' }, { ...scope, ledgerRevision: 'ledger-0' },
    ];
    for (const other of variants) expect(balance(ready, '2027-02-15', other)).toMatchObject({ status: 'held', reason: 'stale_scope' });
    const minuteScope = { ...scope, unit: 'minute', leaveKind: 'custom', leaveTypeId: 'own-type' } as const;
    expect(balance({
      ...ready, scope: minuteScope,
      grants: [{ ...ready.grants[0], units: 120, expiry: { kind: 'no_expiry' } }],
      movements: [{ ...use, allocations: [{ grantId: 'lot-1', units: 31 }] }],
    }, '2027-12-15', minuteScope)).toMatchObject({ status: 'calculated', unit: 'minute', availableUnits: 89 });
  });

  it('holds missing, not-yet-available and expired lot assignments without substituting another grant', () => {
    const otherLot = { ...ready.grants[0], id: 'lot-other', expiry: { kind: 'no_expiry' } } as const;
    for (const candidate of [
      { ...use, allocations: [{ grantId: 'missing', units: 2 }] },
      { ...use, effectiveDateJst: '2027-04-01' },
      { ...use, effectiveDateJst: '2026-12-31' },
    ]) {
      expect(balance({ ...ready, grants: [...ready.grants, otherLot], movements: [candidate] }, '2027-05-01'))
        .toMatchObject({ status: 'held', reason: 'grant_not_available' });
    }
  });

  it('does not return a partial or negative balance when an approved allocation exceeds its lot', () => {
    const result = balance({ ...ready, movements: [
      { ...use, allocations: [{ grantId: 'lot-1', units: 11 }] },
    ] });
    expect(result).toMatchObject({ status: 'held', reason: 'insufficient_balance' });
    expect(result).not.toHaveProperty('availableUnits');
  });

  it('holds conflicting replay, competing approvals, and an attempt to reuse a cancelled approval revision', () => {
    const reissued = { ...use, id: 'use-3', sequence: 3, effectiveDateJst: cancel.effectiveDateJst };
    const conflictingCases = [
      [use, { ...use, evidenceRef: 'different' }],
      [use, { ...reissued, approvalRevision: 'approval-2' }],
      [use, { ...reissued, applicationId: 'request-2', sequence: use.sequence }],
      [use, cancel, reissued],
    ];
    for (const movements of conflictingCases) {
      expect(balance({ ...ready, movements })).toMatchObject({ status: 'held', reason: 'conflicting_evidence' });
    }
  });

  it('rejects stale, unbacked or duplicate cancellations, but accepts exact cancellation replay once', () => {
    for (const movements of [
      [cancel], [use, { ...cancel, expectedApprovalRevision: 'approval-old' }],
      [use, cancel, { ...cancel, id: 'second-cancellation', sequence: 3 }],
    ]) {
      expect(balance({ ...ready, movements })).toMatchObject({ status: 'held', reason: 'invalid_cancellation' });
    }
    expect(balance({ ...ready, movements: [use, cancel, { ...cancel }] })).toMatchObject({
      status: 'calculated', availableUnits: 10, appliedMovementIds: ['use-1', 'cancel-1'],
    });
  });

  it('deduplicates the same approved event when the exact lot allocations are reordered', () => {
    const secondLot = { ...ready.grants[0], id: 'lot-2' };
    const split = { ...use, allocations: [{ grantId: 'lot-1', units: 1 }, { grantId: 'lot-2', units: 1 }] };
    expect(balance({
      ...ready, grants: [...ready.grants, secondLot], movements: [split, { ...split, allocations: [...split.allocations].reverse() }],
    })).toMatchObject({ status: 'calculated', availableUnits: 18, appliedMovementIds: ['use-1'] });
  });

  it('holds malformed dates and ambiguous expiry without interpreting them as unlimited', () => {
    const lot = ready.grants[0];
    for (const altered of [
      { ...lot, availableFromJst: '2027-02-29' },
      { ...lot, expiry: { kind: 'expires', unavailableFromJst: lot.availableFromJst } } as const,
      { ...lot, expiry: { kind: 'unknown' } } as unknown as typeof lot,
    ]) {
      expect(balance({ ...ready, grants: [altered] })).toMatchObject({ status: 'held', reason: 'invalid_grant' });
    }
  });

  it('holds partially decoded arrays rather than producing zero or throwing', () => {
    const noGrants = { ...ready, grants: null } as unknown as Snapshot;
    const noMoves = { ...ready, movements: null } as unknown as Snapshot;
    for (const snapshot of [noGrants, noMoves]) {
      expect(balance(snapshot)).toMatchObject({ status: 'held', reason: 'incomplete_ledger' });
    }
    expect(balance({ ...ready, movements: [null] } as unknown as Snapshot))
      .toMatchObject({ status: 'held', reason: 'invalid_movement' });
  });

  it('does not infer accounting for a draft or partial unit and holds unsafe totals', () => {
    const draft = { ...use, kind: 'draft' } as unknown as Movement;
    for (const movement of [draft, { ...use, allocations: [{ grantId: 'lot-1', units: 0.5 }] }]) {
      expect(balance({ ...ready, movements: [movement] })).toMatchObject({ status: 'held', reason: 'invalid_movement' });
    }
    expect(balance({ ...ready, grants: [...ready.grants, { ...ready.grants[0], id: 'huge', units: Number.MAX_SAFE_INTEGER }] }))
      .toMatchObject({ status: 'held', reason: 'unrepresentable_total' });
  });
});

describe('closed leave ledger carryover (#299)', () => {
  const next = { ...scope, previousLedgerRevision: 'ledger-1', ledgerRevision: 'ledger-2' };
  const prior = {
    ...ready, coverage: { ...ready.coverage, state: 'complete', fromJst: '2027-01-01', throughJst: '2027-02-28' },
    movements: [use, { ...use }],
  } satisfies Snapshot;
  const transfer = {
    previous: prior, evidenceRef: 'adjudicated-transfer', approvedLots: [{ grantId: 'lot-1', units: 8 }],
  };
  const current = {
    scope: next, coverage: { state: 'complete', fromJst: '2027-03-01', throughJst: '2027-12-31' },
    carryover: transfer, grants: [], movements: [],
  } satisfies Snapshot;
  const debit = {
    ...use, id: 'use-2', applicationId: 'request-2', effectiveDateJst: '2027-03-01', evidenceRef: 'use-new',
  };
  const opening = (value: Snapshot) => balance(value, '2027-03-01', next);
  const blocked = (value: Snapshot) => {
    const result = opening(value);
    expect(result.status).toBe('held');
    expect(result).not.toHaveProperty('availableUnits');
    expect(result).not.toHaveProperty('opening');
  };

  it('transfers only the residual and reconciles a replay, new grant, cancellation and original expiry', () => {
    const fresh = { ...ready.grants[0], availableFromJst: '2027-03-01', id: 'fresh', evidenceRef: 'new-grant',
      expiry: { kind: 'no_expiry' } } as const;
    const input = { ...current, grants: [fresh], movements: [debit, { ...debit }] };
    expect(opening(input)).toEqual({
      status: 'calculated', asOfDateJst: '2027-03-01', availableUnits: 16, expiredUnusedUnits: 0,
      nextExpiry: { unavailableFromJst: '2027-04-01', remainingUnits: 6 },
      unit: 'half_day', ledgerRevision: 'ledger-2', policyRevision: 'policy-1', appliedMovementIds: ['use-2'],
      opening: { ledgerRevision: 'ledger-1', evidenceRef: 'adjudicated-transfer', units: 8 },
    });
    const restored = { ...input, movements: [...input.movements, { ...cancel, usageId: 'use-2', effectiveDateJst: '2027-03-02' }] };
    expect(balance(restored, '2027-03-02', next)).toMatchObject({ availableUnits: 18 });
    expect(balance(restored, '2027-04-01', next)).toMatchObject({ availableUnits: 10, expiredUnusedUnits: 8 });
    expect(opening(input)).toMatchObject({ availableUnits: 16 });
    expect(balance(prior)).toMatchObject({ availableUnits: 8 });
  });

  it('holds missing, partial, inflated, duplicated and stale transfers without leaking a partial number', () => {
    const { carryover, ...unbacked } = current;
    blocked(unbacked);
    for (const change of [
      { evidenceRef: ' ' }, { approvedLots: [] }, { approvedLots: [{ grantId: 'lot-1', units: 7 }] },
      { approvedLots: [{ grantId: 'lot-1', units: 10 }] }, { approvedLots: [...carryover.approvedLots, ...carryover.approvedLots] },
      { approvedLots: [{ grantId: 'wrong', units: 8 }] },
    ]) blocked({ ...current, carryover: { ...transfer, ...change } });
    for (const change of [
      { workerId: 'another' }, { employerId: 'another' }, { leaveKind: 'custom' } as const, { unit: 'minute' } as const,
      { ledgerRevision: 'revised-close' }, { policyRevision: 'another' }, { leaveTypeId: 'another' },
    ]) blocked({ ...current, carryover: { ...transfer, previous: { ...prior, scope: { ...scope, ...change } } } });
    expect(balance(current, '2027-03-01', { ...next, previousLedgerRevision: 'revised-close' }))
      .toMatchObject({ status: 'held', reason: 'stale_scope' });
  });

  it('requires complete adjacent periods and never credits a lot that expires at opening JST', () => {
    for (const throughJst of ['2027-02-27', '2027-03-01']) {
      blocked({ ...current, carryover: { ...transfer, previous: { ...prior, coverage: { ...prior.coverage, throughJst } } } });
    }
    const previous = { ...prior, grants: [{ ...ready.grants[0], expiry: { kind: 'expires', unavailableFromJst: '2027-03-01' } }] } satisfies Snapshot;
    blocked({ ...current, carryover: { ...transfer, previous } });
    expect(opening({ ...current, carryover: { ...transfer, previous, approvedLots: [] } }))
      .toMatchObject({ status: 'calculated', availableUnits: 0, opening: { units: 0 } });
    blocked({ ...current, carryover: { ...transfer, previous: { ...prior, coverage: { state: 'incomplete' } } } });
    blocked({ ...current, carryover: { ...transfer, previous: { ...prior, movements: [use, debit] } } });
  });

  it('prevents reissuing closed grant, movement, and application identities or reversing the previous period', () => {
    blocked({ ...current, grants: [{ ...ready.grants[0], availableFromJst: '2027-03-01' }] });
    for (const movement of [
      { ...debit, id: use.id }, { ...debit, applicationId: use.applicationId },
      { ...debit, effectiveDateJst: '2027-02-28' }, { ...cancel, effectiveDateJst: '2027-03-02' },
    ]) expect(balance({ ...current, movements: [movement] }, '2027-03-02', next)).toMatchObject({ status: 'held' });
  });
});

it('groups the earliest explicit expiry across just the currently available positive balances', () => {
  const lot = ready.grants[0];
  const otherLot = { ...lot, id: 'earlier', units: 7 };
  const month = { ...ready, grants: [
    { ...lot, id: 'not-open', availableFromJst: '2027-03-01', expiry: { kind: 'expires', unavailableFromJst: '2027-03-15' } as const },
    { ...lot, id: 'already-expired', expiry: { kind: 'expires', unavailableFromJst: '2027-02-15' } as const },
    { ...lot, id: 'forever', expiry: { kind: 'no_expiry' } as const },
    lot, otherLot,
    { ...lot, id: 'later', expiry: { kind: 'expires', unavailableFromJst: '2027-05-01' } as const },
  ], movements: [use, use] };
  expect(balance(month)).toMatchObject({ status: 'calculated', availableUnits: 35, expiredUnusedUnits: 10,
    nextExpiry: { unavailableFromJst: '2027-04-01', remainingUnits: 15 } });
  expect(balance({ ...month, movements: [use, cancel] })).toMatchObject({ availableUnits: 37,
    nextExpiry: { unavailableFromJst: '2027-04-01', remainingUnits: 17 } });
  expect(balance({ ...ready, coverage: { state: 'incomplete' } })).not.toHaveProperty('nextExpiry');
});
