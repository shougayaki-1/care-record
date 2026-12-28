import { describe, expect, it } from 'vitest';
import { correctionInput, parseCorrection, recloseMonth, recloseQueue, reopenTicket, reason } from './manualRevisionContract';

const workDate = '2026-06-30';
const midnight = Date.parse(`${workDate}T00:00:00+09:00`) / 1000;
const caseId = '66025000-0000-4000-8000-000000000001';
const work = {
  status: 'ready', state: 'pending', workDate, caseId, sourceRevision: 201, version: 202, modeVersion: 203, policyVersion: 204,
  scope: { grantVersion: 205, bindingVersion: 206 }, previousApprovedSeconds: 21600, proposedSeconds: 25200,
  intervals: [
    { kind: 'work', startSecond: midnight + 9 * 3600, endSecond: midnight + 12 * 3600 },
    { kind: 'break', startSecond: midnight + 12 * 3600, endSecond: midnight + 13 * 3600 },
    { kind: 'work', startSecond: midnight + 13 * 3600, endSecond: midnight + 17 * 3600 },
  ],
  reason: '合成テストの訂正', canSubmit: false, canWithdraw: true, canReview: false, workerLabel: null,
};

describe('ordinary correction receipts', () => {
  it('keeps previous approved 6 h and proposed-but-unapproved 7 h separate, with the actual break', () => {
    expect(parseCorrection(work, { workDate })).toMatchObject({
      state: 'pending', previousApprovedSeconds: 21600, proposedSeconds: 25200,
      rows: [{ kind: 'work', from: '09:00:00', until: '12:00:00' },
        { kind: 'break', from: '12:00:00', until: '13:00:00' },
        { kind: 'work', from: '13:00:00', until: '17:00:00' }],
    });
  });
  it('does not collapse work and break or accept inconsistent seconds and unknown date', () => {
    const wrong = { ...work, proposedSeconds: 8 * 3600 };
    const gap = { ...work, intervals: [work.intervals[0], work.intervals[2]] };
    expect(parseCorrection(wrong, { workDate })).toBeNull();
    expect(parseCorrection(gap, { workDate })).toBeNull();
    expect(parseCorrection(work, { workDate: '2026-07-01' })).toBeNull();
    expect(parseCorrection({ ...work, decision: 'approved' }, { workDate })).toBeNull();
  });
  it('keeps reviewer and employee receipts separate even when targets occur on the same day', () => {
    const review = { ...work, scope: { viewGrantVersion: 207, approveGrantVersion: 208 },
      workerLabel: '合成職員', canWithdraw: false, canReview: true };
    expect(parseCorrection(review, { caseId })).not.toBeNull();
    expect(parseCorrection(review, { workDate })).toBeNull();
    expect(parseCorrection(work, { caseId })).toBeNull();
    expect(parseCorrection({ ...review, scope: { viewGrantVersion: 207, approveGrantVersion: 207 } }, { caseId })).toBeNull();
    expect(parseCorrection({ ...review, state: 'remanded' }, { caseId })).toBeNull();
  });
  it('accepts a remand readback with old hours and no review/withdraw action, allowing a new submit', () => {
    expect(parseCorrection({ ...work, state: 'remanded', canSubmit: true, canWithdraw: false }, { workDate }))
      .toMatchObject({ state: 'remanded', previousApprovedSeconds: 21600, proposedSeconds: 25200, canSubmit: true });
    expect(parseCorrection({ ...work, canSubmit: true }, { workDate })).toBeNull();
  });
  it('holds new correction or approval during a pending reseal and never invents controls', () => {
    const sealed = { ...work, state: 'approved', proposedSeconds: null,
      canSubmit: false, canWithdraw: false, heldForReseal: true };
    expect(parseCorrection(sealed, { workDate })).toMatchObject({ heldForReseal: true, canSubmit: false });
    expect(parseCorrection({ ...sealed, canSubmit: true }, { workDate })).toBeNull();
    const reviewer = { ...work, heldForReseal: true, scope: { viewGrantVersion: 207, approveGrantVersion: 208 },
      workerLabel: '合成職員', canWithdraw: false, canReview: true };
    expect(parseCorrection(reviewer, { caseId })).toBeNull();
  });
  it('requires explicit complete submission, bounded reasons, and strict command fields', () => {
    const x = { action: 'submit', requestId: caseId, rows: [{ kind: 'work', from: '09:00', until: '16:00' }], reason: '訂正' };
    expect(correctionInput.safeParse({ ...x, confirmComplete: true }).success).toBe(true);
    expect(correctionInput.safeParse({ ...x, confirmComplete: false }).success).toBe(false);
    expect(correctionInput.safeParse({ action: 'remand', requestId: caseId }).success).toBe(false);
    expect(correctionInput.safeParse({ action: 'approve', requestId: caseId, workedSeconds: 1 }).success).toBe(false);
    expect(reason.safeParse('あ'.repeat(500)).success).toBe(true);
    expect(reason.safeParse('あ'.repeat(501)).success).toBe(false);
    expect(reason.safeParse('a\u200Db').success).toBe(false);
  });
});

describe('ordinary close revision receipts', () => {
  it('accepts only a completed calendar month and rejects duplicate or unknown operations', () => {
    const ready = { status: 'ready', cases: [{ caseId, operation: 'reopen', workerLabel: '職員', officeLabel: '事業所' }], nextCaseId: null };
    expect(recloseMonth.parse('2026-06')).toBe('2026-06-01');
    for (const value of ['2026-13', '2026-06-30', '9999-12', '0001-06', '2026-6']) {
      expect(recloseMonth.safeParse(value).success).toBe(false);
    }
    expect(recloseQueue.safeParse(ready).success).toBe(true);
    expect(recloseQueue.safeParse({ ...ready, cases: [...ready.cases, ...ready.cases] }).success).toBe(false);
    expect(recloseQueue.safeParse({ ...ready, cases: [{ ...ready.cases[0], operation: 'finalize' }] }).success).toBe(false);
  });
  it('preserves an admitted page even when no actionable cases are visible, and bounds the receipt', () => {
    const row = { operation: 'reopen', workerLabel: '職員', officeLabel: '事業所' };
    const id = (n: number) => '26500000-0000-4000-8000-' + String(n).padStart(12, '0');
    const twenty = Array.from({ length: 20 }, (_, i) => ({ ...row, caseId: id(i + 1) }));
    expect(recloseQueue.safeParse({ status: 'ready', cases: twenty, nextCaseId: id(20) }).success).toBe(true);
    expect(recloseQueue.safeParse({ status: 'ready', cases: [], nextCaseId: id(20) }).success).toBe(true);
    expect(recloseQueue.safeParse({ status: 'ready', cases: twenty, nextCaseId: null }).success).toBe(true);
    expect(recloseQueue.safeParse({ status: 'ready', cases: [...twenty, { ...row, caseId: id(21) }], nextCaseId: id(21) }).success).toBe(false);
    expect(recloseQueue.safeParse({ status: 'ready', cases: [], nextCaseId: 'untrusted-cursor' }).success).toBe(false);
    expect(recloseQueue.safeParse({ status: 'ready', cases: [], nextCaseId: null, rawCandidateCount: 21 }).success).toBe(false);
  });
  it('binds displayed workday to the month and verifies exact internal proof shape', () => {
    const body = { status: 'ready', workDate, approvalVersion: 300, decisionId: caseId,
      oldSeconds: 21600, newSeconds: 25200, periodStart: '2026-06-01', officeLabel: '合成', workerLabel: '合成職員',
      reviewId: caseId, headVersion: 400, resultVersion: 401, canReauthenticateWithPassword: true, pin: 'a'.repeat(64) };
    expect(reopenTicket.safeParse(body).success).toBe(true);
    for (const field of ['oldSeconds', 'newSeconds']) {
      expect(reopenTicket.safeParse({ ...body, [field]: 0 }).success).toBe(true);
      for (const value of [undefined, null, '0', -1, 86401, 0.5]) {
        expect(reopenTicket.safeParse({ ...body, [field]: value }).success).toBe(false);
      }
    }
    expect(parseCorrection({ ...work, previousApprovedSeconds: 0 }, { workDate })).toBeNull();
    expect(reopenTicket.safeParse({ ...body, workDate: '2026-07-01' }).success).toBe(false);
    expect(reopenTicket.safeParse({ ...body, approvalVersion: Number.MAX_SAFE_INTEGER + 1 }).success).toBe(false);
    expect(reopenTicket.safeParse({ ...body, pin: 'a'.repeat(63) }).success).toBe(false);
  });
  it('requires 2–31 distinct approvals in calendar order within the sealed month, without a single-day fallback', () => {
    const changes = Array.from({ length: 31 }, (_, i) => ({
      workDate: '2026-07-' + String(i + 1).padStart(2, '0'), approvalVersion: 500 - i,
      oldSeconds: i === 0 ? 0 : 3600, newSeconds: i === 1 ? 0 : 3600,
    }));
    const body = { status: 'ready', decisionId: caseId, reviewId: caseId, periodStart: '2026-07-01',
      officeLabel: '合成', workerLabel: '合成職員', headVersion: 400, resultVersion: 401,
      canReauthenticateWithPassword: true, pin: 'a'.repeat(64) };
    const [first, second] = changes;
    for (const valid of [[first, second], changes]) {
      expect(reopenTicket.safeParse({ ...body, changes: valid }).success).toBe(true);
    }
    for (const invalid of [[], [first], [...changes, first], [second, first], [first, { ...second, workDate: first.workDate }],
      [first, { ...second, workDate: '2026-08-01' }], [first, { ...second, workDate: '2026-07-32' }],
      [first, { ...second, approvalVersion: first.approvalVersion }], [first, { ...second, approvalVersion: 0 }],
      [first, { ...second, oldSeconds: null }], [first, { ...second, newSeconds: 86401 }], [first, { ...second, reason: '非公開' }]]) {
      expect(reopenTicket.safeParse({ ...body, changes: invalid }).success).toBe(false);
    }
    expect(reopenTicket.safeParse({ ...body, ...first, changes }).success).toBe(false);
  });
});
