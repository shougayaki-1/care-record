import { describe, expect, it } from 'vitest';
import { approvalProgress } from './approvalProgress';

describe('#291 current-version approval progress', () => {
  it('uses the current candidate, not a larger prior approved version', () => {
    const progress = approvalProgress([
      { date: '2027-01-01', state: 'verified-work', seconds: 28_800 },
      { date: '2027-01-02', state: 'pending', seconds: 14_400, previousApprovedSeconds: 36_000 },
    ]);
    expect(progress).toEqual({ approvedSeconds: 28_800, pendingSeconds: 14_400,
      confirmedDays: 1, pendingDays: 1, unresolvedDays: 0, timeApprovalPercent: 66 });
  });
  it('withholds rate during remand or missing evidence without counting a historical approval', () => {
    for (const state of ['remanded', 'unknown'] as const) {
      const row = state === 'remanded' ? { date: '2027-01-02', state, previousApprovedSeconds: 36_000 }
        : { date: '2027-01-02', state, reason: 'recheck-required' as const, previousApprovedSeconds: 36_000 };
      expect(approvalProgress([{ date: '2027-01-01', state: 'verified-work', seconds: 28_800 }, row]))
        .toMatchObject({ approvedSeconds: 28_800, pendingSeconds: 0, unresolvedDays: 1, timeApprovalPercent: null });
    }
  });
  it('counts an approved correction once, and never divides by explicit zero', () => {
    expect(approvalProgress([{ date: '2027-01-01', state: 'verified-work', seconds: 21_600, previousApprovedSeconds: 36_000 }]))
      .toMatchObject({ approvedSeconds: 21_600, pendingSeconds: 0, timeApprovalPercent: 100 });
    expect(approvalProgress([{ date: '2027-01-01', state: 'confirmed-nonwork', seconds: 0 }]))
      .toMatchObject({ confirmedDays: 1, timeApprovalPercent: null });
  });
});
