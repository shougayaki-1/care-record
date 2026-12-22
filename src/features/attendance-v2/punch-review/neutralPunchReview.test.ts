import { describe, expect, it } from 'vitest';
import { deriveNeutralPunchReview } from './neutralPunchReview';

type Signal = NonNullable<Parameters<typeof deriveNeutralPunchReview>[0]>;
type Mode = NonNullable<Parameters<typeof deriveNeutralPunchReview>[1]>;

describe('neutral punch review (#298)', () => {
  it('defaults OFF and never reads a supplied cue while OFF', () => {
    const unread: Signal = {
      get status(): never { throw Error('an inactive review must not read the cue'); },
    };
    const inactive = { status: 'not_evaluated', attendanceEffect: 'unchanged' };
    expect(deriveNeutralPunchReview()).toEqual(inactive);
    expect(deriveNeutralPunchReview(unread)).toEqual(inactive);
    expect(deriveNeutralPunchReview(unread, 'off')).toEqual(inactive);
    expect(deriveNeutralPunchReview(unread, 'unknown-mode' as Mode)).toEqual(inactive);
  });

  it('returns only a neutral suggestion for the coarse caller-supplied review reasons', () => {
    for (const reason of ['range_check_uncertain', 'travel_check_uncertain', 'duplicate_signal', 'correction_signal'] as const) {
      expect(deriveNeutralPunchReview({ status: 'requested', reason }, 'review_only')).toEqual({
        status: 'review_suggested', attendanceEffect: 'unchanged',
      });
    }
  });

  it('does not treat opting out, being offline, or lack of accuracy as an adverse signal', () => {
    for (const reason of ['permission_declined', 'offline', 'accuracy_unavailable'] as const) {
      expect(deriveNeutralPunchReview({ status: 'requested', reason }, 'review_only')).toEqual({
        status: 'no_review_suggested', attendanceEffect: 'unchanged',
      });
    }
  });

  it('does not reopen a resolved cue, invent review for missing inputs, or consume a free-text reason', () => {
    for (const status of ['not_requested', 'resolved'] as const) {
      const signal = { status, get reason(): never { throw Error('closed cue must not read a reason'); } };
      expect(deriveNeutralPunchReview(signal, 'review_only')).toEqual({
        status: 'no_review_suggested', attendanceEffect: 'unchanged',
      });
    }
    for (const signal of [
      undefined, { status: 'not_assessed' }, { status: 'unrecognized' }, { status: 'requested', reason: 'arbitrary detail' },
    ]) {
      expect(deriveNeutralPunchReview(signal as Signal | undefined, 'review_only')).toEqual({
        status: 'not_evaluated', attendanceEffect: 'unchanged',
      });
    }
  });

  it('neither reads nor returns extra context and cannot change an accepted punch', () => {
    const original = Object.freeze({ acceptance: 'accepted', fixture: 'immutable-punch' });
    const cue = {
      status: 'requested', reason: 'range_check_uncertain', original,
      get extraContext(): never { throw Error('extra detail must never be consumed'); },
    } as const;
    expect(deriveNeutralPunchReview(cue, 'review_only')).toEqual({
      status: 'review_suggested', attendanceEffect: 'unchanged',
    });
    expect(original).toEqual({ acceptance: 'accepted', fixture: 'immutable-punch' });
  });
});
