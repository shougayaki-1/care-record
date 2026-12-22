import { describe, expect, it } from 'vitest';
import { appendScheduleChange, finalizeScheduledShift } from './finalizedScheduleLedger';

function minute(day: number, hour: number, offset = 0): number {
  return Date.UTC(2027, 0, day, hour - 9, offset) / 60_000;
}

function makeInput() {
  return {
    shiftId: 'shift-1', revision: 'first', publishedAtMinute: minute(3, 12),
    source: { mode: 'pattern', regime: 'ordinary', sourceRevision: 'early-r2', settingsRevision: 'terms-r1' } as const,
    plan: { workerId: 'staff-1', startMinute: minute(4, 9), endMinute: minute(4, 15), breaks: [] },
  };
}

function makeDesignationFixture() {
  const base = makeInput();
  const period = { id: 'january-schedule-r1', startMinute: minute(1, 0), endMinute: minute(32, 0) };
  const input = {
    ...base,
    source: { ...base.source, regime: 'monthly_variable', period } as const,
    plan: { ...base.plan, endMinute: minute(4, 20), breaks: [
      { startMinute: minute(4, 12), endMinute: minute(4, 12, 30) },
      { startMinute: minute(4, 16), endMinute: minute(4, 16, 30) },
    ] },
  };
  const proof = {
    verification: 'trusted_adapter_verified', reference: 'designated-roster-r7',
    shiftId: input.shiftId, originalRevision: input.revision, plan: { ...input.plan, breaks: [...input.plan.breaks].reverse() },
    regime: input.source.regime, mode: input.source.mode, period,
    sourceRevision: input.source.sourceRevision, settingsRevision: input.source.settingsRevision,
    publishedAtMinute: input.publishedAtMinute,
  } as const;
  return { input, proof };
}

const sameDay = {
  shiftId: 'shift-1', expectedRevision: 'first', revision: 'second',
  recordedAtMinute: minute(4, 8), reason: 'confirmed operational change',
} as const;

function finalized(input: Parameters<typeof finalizeScheduledShift>[0] = makeInput()) {
  const result = finalizeScheduledShift(input);
  if (result.status !== 'finalized') throw Error('expected a finalized fixture');
  return result.ledger;
}

describe('finalized schedule ledger (#294)', () => {
  it('retains an original six-hour baseline independently of a same-day two-hour extension (T27)', () => {
    const original = finalized();
    const changed = appendScheduleChange(original, {
      ...sameDay, kind: 'adjust_time', startMinute: minute(4, 9), endMinute: minute(4, 17), breaks: [],
    });
    expect(changed.status).toBe('appended');
    expect(changed.ledger.original).toBe(original.original);
    expect(changed.ledger.original.plan.minutes).toBe(360);
    expect(changed.ledger.current.plan?.minutes).toBe(480);
    expect(changed.ledger.changes).toMatchObject([{
      timing: 'same_shift_day', effectiveDateJst: '2027-01-04', plannedMinuteDelta: 120,
      before: { revision: 'first' }, after: { revision: 'second' },
    }]);
    expect(original.changes).toEqual([]);
    expect(changed.ledger).not.toHaveProperty('actual');
  });

  it('keeps the predesignated ten-hour baseline while recording the latest eleven-hour plan (T35/T36)', () => {
    const { input, proof } = makeDesignationFixture();
    // A trusted plan is equivalent after sorting breaks, not after changing any interval or the worker.
    const result = finalizeScheduledShift(input, proof);
    if (result.status !== 'finalized') throw Error('expected a predesignated fixture');
    const extended = appendScheduleChange(result.ledger, {
      ...sameDay, kind: 'adjust_time', startMinute: minute(4, 9), endMinute: minute(4, 21), breaks: result.ledger.original.plan.breaks,
    });
    expect(extended.ledger.original).toMatchObject({
      source: { advanceDesignationRef: 'designated-roster-r7', period: { id: 'january-schedule-r1' } }, plan: { minutes: 600 },
    });
    expect(extended.ledger.current.plan?.minutes).toBe(660);
  });

  it('does not fall back to ordinary when the advance designation is absent or not yet in effect (T42)', () => {
    const { input, proof } = makeDesignationFixture();
    expect(finalizeScheduledShift(input)).toEqual({ status: 'missing_advance_designation' });
    const late = { ...input, publishedAtMinute: input.plan.startMinute + 1 };
    expect(finalizeScheduledShift(late, { ...proof, publishedAtMinute: late.publishedAtMinute }))
      .toEqual({ status: 'missing_advance_designation' });
  });

  it('holds a raw nonblank reference even if entered one minute before the shift', () => {
    const { input } = makeDesignationFixture();
    const candidate = {
      ...input, publishedAtMinute: input.plan.startMinute - 1,
      source: { ...input.source, advanceDesignationRef: 'raw-reference' },
    };
    expect(finalizeScheduledShift(candidate)).toEqual({ status: 'missing_advance_designation' });
  });

  it('holds a trusted proof scoped to a different worker, shift, period, revision, publication time, or plan', () => {
    const { input, proof } = makeDesignationFixture();
    const mismatches = [
      { ...proof, shiftId: 'other-shift' }, { ...proof, originalRevision: 'other-original' },
      { ...proof, period: { ...proof.period, id: 'other-period' } },
      { ...proof, period: { ...proof.period, endMinute: minute(31, 0) } },
      { ...proof, sourceRevision: 'source-r3' }, { ...proof, settingsRevision: 'terms-r2' },
      { ...proof, mode: 'weekday' as const },
      { ...proof, publishedAtMinute: proof.publishedAtMinute - 1 },
      { ...proof, plan: { ...proof.plan, workerId: 'other-worker' } },
      { ...proof, plan: { ...proof.plan, endMinute: proof.plan.endMinute + 30 } },
      { ...proof, plan: { ...proof.plan, breaks: [{ startMinute: minute(4, 15), endMinute: minute(4, 16) }] } },
    ];
    for (const wrong of mismatches) {
      expect(finalizeScheduledShift(input, wrong)).toEqual({ status: 'missing_advance_designation' });
    }
  });

  it('holds matching evidence outside its certified JST period', () => {
    const { input, proof } = makeDesignationFixture();
    const period = { ...proof.period, startMinute: minute(5, 0) };
    expect(finalizeScheduledShift({ ...input, source: { ...input.source, period } }, { ...proof, period }))
      .toEqual({ status: 'missing_advance_designation' });
  });

  it('retains dated reassign/cancel decisions and their before-and-after versions without altering the original', () => {
    const original = finalized();
    const replacement = appendScheduleChange(original, { ...sameDay, kind: 'reassign', workerId: 'staff-2', reason: 'sick cover' });
    const cancellation = appendScheduleChange(replacement.ledger, {
      ...sameDay, expectedRevision: 'second', revision: 'third', kind: 'cancel', recordedAtMinute: minute(4, 10),
    });
    expect(cancellation.ledger.original.plan.workerId).toBe('staff-1');
    expect(cancellation.ledger.current).toEqual({ revision: 'third', plan: null });
    expect(cancellation.ledger.changes).toMatchObject([
      { reason: 'sick cover', plannedMinuteDelta: 0, after: { plan: { workerId: 'staff-2' } } },
      { kind: 'cancel', plannedMinuteDelta: -360, before: { plan: { workerId: 'staff-2' } }, after: { plan: null } },
    ]);
    expect(appendScheduleChange(cancellation.ledger, {
      ...sameDay, expectedRevision: 'third', revision: 'fourth', recordedAtMinute: minute(4, 11), kind: 'reassign', workerId: 'staff-3',
    })).toEqual({ status: 'separate_review_required', ledger: cancellation.ledger });
  });

  it('does not retroactively replace an earlier settings version when a new future schedule is finalized (T50)', () => {
    const earlier = finalized();
    const input = makeInput();
    for (const mode of ['fixed', 'weekday', 'pattern', 'individual'] as const) {
      const newer = finalizeScheduledShift({
        ...input, shiftId: 'future-shift', publishedAtMinute: minute(29, 12),
        source: { ...input.source, mode, settingsRevision: 'terms-r2' },
        plan: { ...input.plan, startMinute: minute(33, 10), endMinute: minute(33, 17) },
      });
      expect(newer).toMatchObject({
        status: 'finalized', ledger: { effectiveDateJst: '2027-02-02', original: { source: { mode, settingsRevision: 'terms-r2' } } },
      });
    }
    expect(earlier.original.source.settingsRevision).toBe('terms-r1');
    expect(earlier.original.plan.minutes).toBe(360);
  });

  it('rejects stale writes, reused versions, and post-day or moved-duty-date changes, retaining exact snapshots', () => {
    const initial = finalized();
    const moved = appendScheduleChange(initial, { ...sameDay, kind: 'reassign', workerId: 'staff-2' }).ledger;
    const operation = { ...sameDay, expectedRevision: 'second', revision: 'third', kind: 'cancel' } as const;
    for (const change of [{ ...operation, expectedRevision: 'first' }, { ...operation, revision: 'first' }, { ...operation, shiftId: 'wrong' }]) {
      expect(appendScheduleChange(moved, change)).toEqual({ status: 'conflict', ledger: moved });
    }
    expect(appendScheduleChange(moved, { ...operation, recordedAtMinute: minute(5, 0) }))
      .toEqual({ status: 'separate_review_required', ledger: moved });
    expect(appendScheduleChange(moved, {
      ...operation, kind: 'adjust_time', startMinute: minute(5, 9), endMinute: minute(5, 15), breaks: [],
    })).toEqual({ status: 'separate_review_required', ledger: moved });
    expect(appendScheduleChange(moved, { ...operation, recordedAtMinute: minute(4, 7) }))
      .toEqual({ status: 'invalid', ledger: moved });
  });

  it('uses JST for an overnight duty date, validates breaks, and detaches retained inputs', () => {
    const input = makeInput();
    const pause = { startMinute: minute(5, 0), endMinute: minute(5, 1) };
    const plan = { ...input.plan, startMinute: minute(4, 22), endMinute: minute(5, 7), breaks: [pause] };
    const result = finalized({ ...input, plan });
    expect(result.effectiveDateJst).toBe('2027-01-04');
    expect(result.original.plan.minutes).toBe(480);
    pause.endMinute = minute(5, 2);
    expect(result.original.plan.breaks[0].endMinute).toBe(minute(5, 1));
    expect(Object.isFrozen(result.original.plan.breaks[0])).toBe(true);
    expect(finalizeScheduledShift({
      ...input, plan: { ...plan, breaks: [pause, { startMinute: minute(5, 1), endMinute: minute(5, 3) }] },
    })).toEqual({ status: 'invalid' });
    expect(appendScheduleChange(result, {
      ...sameDay, recordedAtMinute: minute(3, 16), kind: 'reassign', workerId: 'staff-2',
    }).ledger.changes[0]?.timing).toBe('before_shift_day');
  });
});
