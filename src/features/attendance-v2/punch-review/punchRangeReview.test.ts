import { describe, expect, it, vi } from 'vitest';
import { reviewPunchRange } from './punchRangeReview';

const pin = { workspaceId: 'workspace', workerId: 'worker', eventId: 'event', policyRevision: 'r1' };
const policy = { mode: 'range_only', trigger: 'punch', pin, radiusMetres: 100 } as const;
const grant = { purpose: 'punch_range_only', pin } as const;
const sample = { status: 'measured', pin, distanceMetres: 120, uncertaintyMetres: 10 } as const;
const inactive = { status: 'not_evaluated', attendanceEffect: 'unchanged' };
const neutral = { status: 'no_review_suggested', attendanceEffect: 'unchanged' };
const suggested = { status: 'review_suggested', attendanceEffect: 'unchanged' };

describe('range-only punch review (#298)', () => {
  it('never reads an estimate by default, for other modes, or with only attendance read access', () => {
    const read = vi.fn(() => sample);
    expect(reviewPunchRange(pin, read)).toEqual(inactive);
    for (const mode of ['off', 'store_at_punch', 'worker_started_travel'] as const) {
      expect(reviewPunchRange(pin, read, { mode }, grant)).toEqual(inactive);
    }
    expect(reviewPunchRange(pin, read, policy)).toEqual(inactive);
    const wrong = { ...grant, purpose: 'attendance_read' } as unknown as typeof grant;
    expect(reviewPunchRange(pin, read, policy, wrong)).toEqual(inactive);
    expect(read).not.toHaveBeenCalled();
  });

  it('binds the policy, grant and estimate to the same event, worker, workspace and policy version', () => {
    for (const key of ['workspaceId', 'workerId', 'eventId', 'policyRevision']) {
      const other = { ...pin, [key]: 'other' };
      const read = vi.fn(() => ({ ...sample, pin: other }));
      expect(reviewPunchRange(pin, read, { ...policy, pin: other }, grant)).toEqual(inactive);
      expect(reviewPunchRange(pin, read, policy, { ...grant, pin: other })).toEqual(inactive);
      expect(read).not.toHaveBeenCalled();
      expect(reviewPunchRange(pin, read, policy, grant)).toEqual(inactive);
      expect(read).toHaveBeenCalledOnce();
    }
  });

  it('suggests review only when the estimate remains outside after allowing for uncertainty', () => {
    for (const distanceMetres of [0, 99, 100, 101, 110, 111]) {
      const estimate = { ...sample, distanceMetres, get coordinates(): never { throw Error('must not access'); } };
      expect(reviewPunchRange(pin, () => estimate, policy, grant)).toEqual(distanceMetres > 110 ? suggested : neutral);
    }
  });

  it('treats refusal, unavailable accuracy, offline operation and failures as non-adverse', () => {
    for (const status of ['permission_declined', 'offline', 'accuracy_unavailable'] as const) {
      expect(reviewPunchRange(pin, () => ({ pin, status }), policy, grant)).toEqual(neutral);
    }
    expect(reviewPunchRange(pin, () => { throw Error('private detail'); }, policy, grant)).toEqual(inactive);
    for (const bad of [-1, Infinity, NaN]) {
      const read = vi.fn(() => sample);
      expect(reviewPunchRange(pin, read, { ...policy, radiusMetres: bad }, grant)).toEqual(inactive);
      expect(read).not.toHaveBeenCalled();
      expect(reviewPunchRange(pin, () => ({ ...sample, distanceMetres: bad }), policy, grant)).toEqual(inactive);
      expect(reviewPunchRange(pin, () => ({ ...sample, uncertaintyMetres: bad }), policy, grant)).toEqual(inactive);
    }
  });
});
