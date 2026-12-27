import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readManualOwnEntry, type ManualEntryPorts } from '../me/manual/manualOwnEntryWeb';
import {
  confirmManualInitialReview, readDailyApprovalPreview, manualReviewTodayJst, readManualInitialReview, readManualReviewQueue, type ManualReviewPorts,
} from './manualInitialReviewWeb';

const id = (n: number) => `02160000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const scope = { actorId: id(1), organizationId: id(2), sessionId: id(3) };
const day = '2026-12-23';
const caseId = id(4);
const epoch = (clock: string) => Date.parse(`${day}T${clock}+09:00`) / 1_000;
const fixture = {
  status: 'ready', caseId, workDate: day, workerLabel: '合成職員A', workedSeconds: 27_900,
  intervals: [
    { kind: 'work', startSecond: epoch('09:00:00'), endSecond: epoch('12:00:00') },
    { kind: 'break', startSecond: epoch('12:00:00'), endSecond: epoch('13:00:00') },
    { kind: 'work', startSecond: epoch('13:00:00'), endSecond: epoch('17:45:00') },
  ],
  decisionState: 'pending', decisionVersion: null, approvalVersion: null, reason: null,
  sourceRevision: 9, viewGrantVersion: 11, approveGrantVersion: 12, modeVersion: 13, policyVersion: 14,
};
const ports = {
  permitted: vi.fn<ManualReviewPorts['permitted']>(),
  readWorkspace: vi.fn<ManualReviewPorts['readWorkspace']>(),
  listCases: vi.fn<ManualReviewPorts['listCases']>(),
  readCase: vi.fn<ManualReviewPorts['readCase']>(),
  writeCase: vi.fn<ManualReviewPorts['writeCase']>(),
};
const selfPorts = {
  permitted: vi.fn<ManualEntryPorts['permitted']>(),
  readWorkspace: vi.fn<ManualEntryPorts['readWorkspace']>(),
  readDay: vi.fn<ManualEntryPorts['readDay']>(),
};
const approved = { status: 'confirmed', decisionState: 'approved', decisionVersion: 21 };
const queueCase = { caseId, workDate: day, workerLabel: fixture.workerLabel };

async function pin() {
  const result = await readManualInitialReview(caseId, ports);
  if (result.state !== 'ready' || !result.confirm) throw new Error('fixture must be actionable');
  return result.confirm;
}

beforeEach(() => {
  vi.resetAllMocks();
  ports.permitted.mockReturnValue(true);
  ports.readWorkspace.mockResolvedValue(scope);
  ports.listCases.mockResolvedValue({ status: 'ready', cases: [queueCase] });
  ports.readCase.mockResolvedValue(fixture);
  ports.writeCase.mockResolvedValue(approved);
  selfPorts.permitted.mockReturnValue(true);
  selfPorts.readWorkspace.mockResolvedValue(scope);
});

describe('day-specific manual submission review', () => {
  it('uses JST date and refuses bad dates, case IDs and OFF before authentication or lookup', async () => {
    expect(manualReviewTodayJst(new Date('2026-12-22T15:00:00Z'))).toBe(day);
    expect(await readManualReviewQueue('2026-02-30', ports)).toEqual({ state: 'denied' });
    expect(await readManualInitialReview('not-a-case', ports)).toEqual({ state: 'denied' });
    ports.permitted.mockReturnValue(false);
    expect(await readManualReviewQueue(day, ports)).toEqual({ state: 'denied' });
    expect(await readManualInitialReview(caseId, ports)).toEqual({ state: 'denied' });
    expect(ports.readWorkspace).not.toHaveBeenCalled();
    expect(ports.listCases).not.toHaveBeenCalled();
    expect(ports.readCase).not.toHaveBeenCalled();
  });

  it('distinguishes an authorized empty day from held and rejected; rejects duplicates and wrong dates', async () => {
    for (const [raw, expected] of [
      [{ status: 'ready', cases: [] }, { state: 'ready', cases: [] }],
      [{ status: 'held' }, { state: 'held' }],
      [{ status: 'denied' }, { state: 'denied' }],
      [{ status: 'ready', cases: [queueCase, queueCase] }, { state: 'denied' }],
      [{ status: 'ready', cases: [{ ...queueCase, workDate: '2026-12-22' }] }, { state: 'denied' }],
    ] as const) {
      ports.listCases.mockResolvedValueOnce(raw);
      expect(await readManualReviewQueue(day, ports)).toEqual(expected);
    }
  });

  it.each(['actorId', 'organizationId', 'sessionId'] as const)('does not expose a changed %s or use an old rendered decision', async key => {
    ports.readWorkspace.mockResolvedValueOnce(scope).mockResolvedValueOnce({ ...scope, [key]: id(99) });
    expect(await readManualReviewQueue(day, ports)).toEqual({ state: 'denied' });
    ports.readWorkspace.mockResolvedValueOnce(scope).mockResolvedValueOnce({ ...scope, [key]: id(99) });
    expect(await readManualInitialReview(caseId, ports)).toEqual({ state: 'denied' });
    const current = await pin();
    ports.readCase.mockClear();
    ports.readWorkspace.mockResolvedValue({ ...scope, [key]: id(99) });
    expect(await confirmManualInitialReview(current, { action: 'approve' }, ports)).toBe('denied');
    expect(ports.readCase).not.toHaveBeenCalled();
    expect(ports.writeCase).not.toHaveBeenCalled();
  });

  it('exposes same-day work and breaks to a reviewer without projecting org, actor, pin, or case IDs', async () => {
    const result = await readManualInitialReview(caseId, ports);
    if (result.state !== 'ready') throw new Error('expected authorized data');
    expect(result.view).toEqual({
      workerLabel: fixture.workerLabel, workDate: day, decisionState: 'pending', workedSeconds: 27_900,
      intervals: [
        { kind: 'work', from: '09:00:00', until: '12:00:00' }, { kind: 'break', from: '12:00:00', until: '13:00:00' },
        { kind: 'work', from: '13:00:00', until: '17:45:00' },
      ],
    });
  });

  it.each([
    { workedSeconds: 27_901 }, { approvalVersion: 9 }, { decisionVersion: 2 },
    { intervals: [{ kind: 'work', startSecond: epoch('23:59:00'), endSecond: epoch('23:59:59') + 2 }] },
    { intervals: [...fixture.intervals.slice(0, 2), { ...fixture.intervals[2], startSecond: epoch('12:50:00') }] },
    { decisionState: 'remanded', decisionVersion: 11, reason: null },
  ])('does not show inconsistent receipt data (%o)', async change => {
    ports.readCase.mockResolvedValueOnce({ ...fixture, ...change });
    expect(await readManualInitialReview(caseId, ports)).toEqual({ state: 'held' });
    expect(ports.writeCase).not.toHaveBeenCalled();
  });

  it.each(['sourceRevision', 'viewGrantVersion', 'approveGrantVersion', 'modeVersion', 'policyVersion'] as const)(
    'performs no write when the %s visible version changes', async field => {
      const current = await pin();
      ports.readCase.mockResolvedValue({ ...fixture, [field]: fixture[field] + 1 });
      expect(await confirmManualInitialReview(current, { action: 'approve' }, ports)).toBe('changed');
      expect(ports.writeCase).not.toHaveBeenCalled();
    },
  );

  it('uses a server-generated request and pinned grants; never accepts a caller ID or retries unknown', async () => {
    const current = await pin();
    expect(await confirmManualInitialReview(current, { action: 'approve', requestId: id(29) }, ports)).toBe('held');
    expect(ports.writeCase).not.toHaveBeenCalled();
    expect(await confirmManualInitialReview(current, { action: 'approve' }, ports)).toBe('approved');
    expect(ports.writeCase).toHaveBeenCalledExactlyOnceWith({
      organizationId: scope.organizationId, caseId, requestId: current.requestId, operation: 'approve', reason: null,
      sourceRevision: 9, viewGrantVersion: 11, approveGrantVersion: 12, modeVersion: 13, policyVersion: 14, decisionVersion: null,
    });
    ports.writeCase.mockClear().mockImplementationOnce(async () => {
      ports.readWorkspace.mockResolvedValue({ ...scope, sessionId: id(89) });
      return approved;
    });
    expect(await confirmManualInitialReview(current, { action: 'approve' }, ports)).toBe('unknown');
    expect(ports.writeCase).toHaveBeenCalledTimes(1);
  });

  it('retains a completed decision as read-only and does not reproject the remand reason to the queue or detail', async () => {
    const current = await pin();
    for (const reason of ['', ' ', ' trailing ', 'line\nbreak', '長'.repeat(501)]) {
      expect(await confirmManualInitialReview(current, { action: 'remand', reason }, ports)).toBe('held');
    }
    expect(ports.writeCase).not.toHaveBeenCalled();
    ports.writeCase.mockResolvedValueOnce({ ...approved, decisionState: 'remanded' });
    const reason = '休憩時間を確認してください';
    expect(await confirmManualInitialReview(current, { action: 'remand', reason }, ports)).toBe('remanded');
    expect(ports.writeCase).toHaveBeenCalledTimes(1);
    ports.readCase.mockResolvedValueOnce({ ...fixture, decisionState: 'remanded', decisionVersion: 21, reason });
    const readback = await readManualInitialReview(caseId, ports);
    expect(readback).toMatchObject({ state: 'ready', confirm: null, view: { decisionState: 'remanded' } });
    expect(JSON.stringify(readback)).not.toContain(reason);
  });
});

describe('authorized worker readback', () => {
  it('separates pending, approved, remanded, legacy and unknown; does not project an unintended reason', async () => {
    const raw = { status: 'submitted', workDate: day };
    const reason = '勤務区間を確認してください';
    for (const [value, expected] of [
      [raw, { state: 'submitted' }],
      [{ ...raw, decisionState: 'pending', reason: null }, { state: 'submitted', review: { state: 'pending' } }],
      [{ ...raw, decisionState: 'approved' }, { state: 'submitted', review: { state: 'approved' } }],
      [{ ...raw, decisionState: 'remanded', reason }, { state: 'submitted', review: { state: 'remanded', reason } }],
      [{ ...raw, decisionState: 'approved', reason }, { state: 'submitted', review: { state: 'unknown' } }],
      [{ ...raw, decisionState: 'remanded', reason: null }, { state: 'submitted', review: { state: 'unknown' } }],
    ] as const) {
      selfPorts.readDay.mockResolvedValueOnce(value);
      expect(await readManualOwnEntry(day, selfPorts)).toEqual(expected);
    }
    selfPorts.readDay.mockResolvedValueOnce({ ...raw, decisionState: 'remanded', reason });
    selfPorts.readWorkspace.mockResolvedValueOnce(scope).mockResolvedValueOnce({ ...scope, actorId: id(998) });
    expect(await readManualOwnEntry(day, selfPorts)).toEqual({ state: 'denied' });
  });
});

describe('explicit daily batch preview', () => {
  const pending = {
    permitted: () => true, readWorkspace: async () => scope, readEntry: vi.fn(),
    readPage: vi.fn<() => Promise<unknown>>(),
  };
  it('does not bind an approval for a pending historical case missing from the exact-day queue', async () => {
    pending.readPage.mockResolvedValue({ status: 'ready', cases: [], nextCaseId: null });
    const batch = await readDailyApprovalPreview(day, ports, pending);
    if (batch.state !== 'ready') throw Error('expected preview');
    expect(batch.items[0].confirm).toBeNull();
    expect(pending.readPage).toHaveBeenCalledWith(scope.organizationId, '2026-12-01', day, undefined);
    expect(ports.writeCase).not.toHaveBeenCalled();
  });
  it('never exposes a partial preview after a session change, incomplete page or mismatch', async () => {
    const initial = { ...queueCase, kind: 'initial' };
    const page = { status: 'ready', cases: [initial], nextCaseId: null };
    pending.readPage.mockResolvedValue(page);
    expect(await readDailyApprovalPreview(day, ports, {
      ...pending, readWorkspace: async () => ({ ...scope, sessionId: id(10) }),
    })).toEqual({ state: 'held' });
    pending.readPage.mockResolvedValue({ ...page, nextCaseId: id(6) });
    expect(await readDailyApprovalPreview(day, ports, pending)).toEqual({ state: 'held' });
    pending.readPage.mockResolvedValue({ ...page, cases: [{ ...initial, workerLabel: '別の合成職員' }] });
    expect(await readDailyApprovalPreview(day, ports, pending)).toEqual({ state: 'held' });
  });
  it('binds each pending submission separately and skips a changed version on approval', async () => {
    const second = { ...queueCase, caseId: id(8), workerLabel: '合成職員B' };
    ports.listCases.mockResolvedValue({ status: 'ready', cases: [queueCase, second] });
    pending.readPage.mockResolvedValue({ status: 'ready', cases: [queueCase, second].map(row => ({ ...row, kind: 'initial' })), nextCaseId: null });
    const next = { ...fixture, ...second };
    ports.readCase.mockImplementation(async input => input.caseId === caseId ? fixture : next);
    const batch = await readDailyApprovalPreview(day, ports, pending);
    if (batch.state !== 'ready') throw Error('expected a preview');
    const [first, other] = batch.items.map(item => item.confirm);
    if (!first || !other) throw Error('expected pins');
    expect(first.requestId).not.toBe(other.requestId);
    expect(ports.writeCase).not.toHaveBeenCalled();
    expect(await confirmManualInitialReview(first, { action: 'approve' }, ports)).toBe('approved');
    ports.readCase.mockResolvedValue({ ...next, sourceRevision: 10 });
    expect(await confirmManualInitialReview(other, { action: 'approve' }, ports)).toBe('changed');
    expect(ports.writeCase).toHaveBeenCalledTimes(1);
  });
  it('rejects a scope switch between queue and detail, even for a completed record', async () => {
    ports.readWorkspace.mockResolvedValueOnce(scope).mockResolvedValueOnce(scope).mockResolvedValueOnce(scope)
      .mockResolvedValue({ ...scope, sessionId: id(9) });
    expect(await readDailyApprovalPreview(day, ports, pending)).toEqual({ state: 'denied' });
    expect(ports.readCase).not.toHaveBeenCalled();
  });
  it('discards incomplete or changed lists and never reads when OFF', async () => {
    ports.listCases.mockResolvedValueOnce({ status: 'ready', cases: [queueCase] }).mockResolvedValue({ status: 'ready', cases: [] });
    expect(await readDailyApprovalPreview(day, ports, pending)).toEqual({ state: 'held' });
    ports.permitted.mockReturnValue(false);
    ports.readWorkspace.mockClear();
    expect(await readDailyApprovalPreview(day, ports, pending)).toEqual({ state: 'denied' });
    expect(ports.readWorkspace).not.toHaveBeenCalled();
  });
});
