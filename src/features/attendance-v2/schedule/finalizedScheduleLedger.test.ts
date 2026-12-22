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
    const input = makeInput();
    const result = finalizeScheduledShift({
      ...input,
      source: { ...input.source, regime: 'monthly_variable', advanceDesignationRef: 'designated-roster-r7' },
      plan: { ...input.plan, endMinute: minute(4, 20), breaks: [{ startMinute: minute(4, 12), endMinute: minute(4, 13) }] },
    });
    if (result.status !== 'finalized') throw Error('expected a predesignated fixture');
    const extended = appendScheduleChange(result.ledger, {
      ...sameDay, kind: 'adjust_time', startMinute: minute(4, 9), endMinute: minute(4, 21), breaks: result.ledger.original.plan.breaks,
    });
    expect(extended.ledger.original).toMatchObject({
      source: { advanceDesignationRef: 'designated-roster-r7' }, plan: { minutes: 600 },
    });
    expect(extended.ledger.current.plan?.minutes).toBe(660);
  });

  it('does not fall back to ordinary when the advance designation is absent or not yet in effect (T42)', () => {
    const input = makeInput();
    expect(finalizeScheduledShift({
      ...input, source: { ...input.source, regime: 'monthly_variable', advanceDesignationRef: null },
    })).toEqual({ status: 'missing_advance_designation' });
    expect(finalizeScheduledShift({
      ...input, publishedAtMinute: input.plan.startMinute + 1,
      source: { ...input.source, regime: 'monthly_variable', advanceDesignationRef: 'late-roster' },
    })).toEqual({ status: 'missing_advance_designation' });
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
