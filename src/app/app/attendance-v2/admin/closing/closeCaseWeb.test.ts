import { describe, expect, it, vi } from 'vitest';
import { confirmCloseCase, prepareCloseCase, readMultiOfficeTotals } from './closeCaseWeb';

vi.mock('server-only', () => ({}));

const caseId = '00000000-0000-4000-8000-000000000001';
const reviewId = '00000000-0000-4000-8000-000000000002';
const scope = { organizationId: '00000000-0000-4000-8000-000000000003',
  actorId: '00000000-0000-4000-8000-000000000004', sessionId: '00000000-0000-4000-8000-000000000005' };
const common = { caseId, reviewId, officeLabel: '合成事業所', workerLabel: '合成職員',
  expiresAt: '2099-06-10T00:00:00+09:00', canReauthenticateWithPassword: true };
const nonwork = { ...common, status: 'ready', workDate: '2099-05-02', kind: 'confirmed-no-work' };
const revision = 'a'.repeat(64);
const proof = 'l'.repeat(43);
const month = { ...common, status: 'ready', periodStart: '2099-06-01', periodEndExclusive: '2099-07-01',
  days: Array.from({ length: 30 }, (_, i) => ({ day: `2099-06-${String(i + 1).padStart(2, '0')}`,
    state: i < 8 ? 'confirmed-nonwork' : 'work', confirmedWorkedSeconds: i < 8 ? 0 : 28800 })),
  missingDays: 0, confirmedWorkedSeconds: 22 * 28800, candidateRevision: revision };
const incomplete = { ...month, status: 'incomplete',
  days: month.days.map((d, i) => i === 0 ? { ...d, state: 'unconfirmed', confirmedWorkedSeconds: null } : d),
  missingDays: 1, confirmedWorkedSeconds: null, candidateRevision: null };
const form = () => { const f = new FormData(); f.set('password', '合成'); f.set('intent', 'confirm-fixed-close-case'); return f; };
const make = (record: unknown = nonwork) => ({
  permitted: vi.fn(() => true), workspace: vi.fn(async () => scope),
  read: vi.fn(async (): Promise<unknown> => record),
  proof: vi.fn(async () => proof), confirm: vi.fn(async (): Promise<unknown> => true),
});
async function pinned(lane: 'month' | 'nonwork', ports: ReturnType<typeof make>) {
  const a = await prepareCloseCase(lane, caseId, ports);
  if (!a) throw new Error('valid fixture must have a pin');
  return a;
}

describe('the exact visible closing cases', () => {
  it('blocks all reads with the feature off and sends no role or review IDs to the client', async () => {
    const p = make();
    p.permitted.mockReturnValueOnce(false);
    expect(await prepareCloseCase('nonwork', caseId, p)).toBeNull();
    expect(p.workspace).not.toHaveBeenCalled();
    const a = await pinned('nonwork', p);
    expect(a.view).toEqual({ status: 'ready', workDate: nonwork.workDate, kind: nonwork.kind, workerLabel: common.workerLabel,
      officeLabel: common.officeLabel, expiresAt: common.expiresAt, canReauthenticateWithPassword: true });
  });
  it('suppresses stale authorized labels when the last native read no longer trusts the case', async () => {
    const p = make();
    p.read.mockResolvedValueOnce(nonwork).mockResolvedValueOnce(null);
    expect(await prepareCloseCase('nonwork', caseId, p)).toBeNull();
    expect(p.read).toHaveBeenCalledTimes(2);
  });
  it('checks a ticket around the independent inbox probe without a third month manifest', async () => {
    const p = make(month);
    const check = vi.fn(async () => {
      expect(p.read).toHaveBeenCalledTimes(1);
      p.read.mockResolvedValue(incomplete);
    });
    expect(await prepareCloseCase('month', caseId, p, check)).toBeNull();
    expect(check).toHaveBeenCalledTimes(1);
    expect(p.read).toHaveBeenCalledTimes(2);
    expect(await prepareCloseCase('month', caseId, make(null), check)).toBeNull();
    expect(check).toHaveBeenCalledTimes(1);
    expect(p.confirm).not.toHaveBeenCalled();
    const off = make(month);
    expect(await prepareCloseCase('month', caseId, off, async () => {
      off.permitted.mockReturnValue(false);
    })).toBeNull();
    expect(off.workspace).toHaveBeenCalledTimes(1);
    expect(off.read).toHaveBeenCalledTimes(1);
  });
  it('requires every zero in a zero-second month to be an independently confirmed non-work day', async () => {
    const zero = { ...month, confirmedWorkedSeconds: 0,
      days: month.days.map(d => ({ ...d, state: 'confirmed-nonwork', confirmedWorkedSeconds: 0 })) };
    const a = await pinned('month', make(zero));
    expect(a.view).toMatchObject({ status: 'ready', confirmedWorkedSeconds: 0 });
    for (const state of ['work', 'unconfirmed']) {
      const invalid = { ...zero, days: [{ ...zero.days[0], state }, ...zero.days.slice(1)] };
      expect(await prepareCloseCase('month', caseId, make(invalid))).toBeNull();
    }
  });
  it('validates a complete month and never treats a missing day as zero or a partial total', async () => {
    const complete = await pinned('month', make(month));
    expect(complete.view).toMatchObject({ status: 'ready', confirmedWorkedSeconds: 633600, missingDays: 0 });
    const missing = await pinned('month', make(incomplete));
    expect(missing.view).toMatchObject({ status: 'incomplete', confirmedWorkedSeconds: null, missingDays: 1 });
    const p = make(incomplete);
    expect(await confirmCloseCase(missing.pin, 'idle', form(), p)).toBe('unavailable');
    expect(p.proof).not.toHaveBeenCalled();
  });
  it.each([
    { ...month, days: month.days.slice(1) },
    { ...month, confirmedWorkedSeconds: 0 },
    { ...month, days: month.days.map((d, i) => i === 2 ? { ...d, day: '2099-06-01' } : d) },
    { ...incomplete, confirmedWorkedSeconds: 633600 },
    { ...incomplete, days: [{ ...incomplete.days[0], confirmedWorkedSeconds: 0 }, ...incomplete.days.slice(1)] },
  ])('rejects a contradictory month %j', async record => {
    expect(await prepareCloseCase('month', caseId, make(record))).toBeNull();
  });
  it('reauthenticates and posts only the exact server-held case and closed month candidate', async () => {
    const p = make(month);
    const a = await pinned('month', p);
    const input = form();
    input.set('caseId', scope.actorId);
    input.set('candidateRevision', '0'.repeat(64));
    expect(await confirmCloseCase(a.pin, 'idle', input, p)).toBe('confirmed');
    expect(p.proof).toHaveBeenCalledWith('合成', { organizationId: scope.organizationId, decisionId: caseId, reviewId });
    expect(p.confirm).toHaveBeenCalledExactlyOnceWith('month', { organizationId: scope.organizationId, caseId, reviewId, proof, revision });
  });
  it('does not use a fresh password proof for a changed case or another workspace/session', async () => {
    const p = make();
    const a = await pinned('nonwork', p);
    p.proof.mockImplementationOnce(async () => {
      p.read.mockResolvedValue(null);
      return proof;
    });
    expect(await confirmCloseCase(a.pin, 'idle', form(), p)).toBe('unavailable');
    expect(p.confirm).not.toHaveBeenCalled();
    p.read.mockResolvedValue(nonwork);
    p.workspace.mockResolvedValue({ ...scope, sessionId: reviewId });
    expect(await confirmCloseCase(a.pin, 'idle', form(), p)).toBe('unavailable');
    expect(p.proof).toHaveBeenCalledTimes(1);
  });
  it('treats the unresolved RPC as unknown, returns no proof and never retries automatically', async () => {
    const p = make();
    const a = await pinned('nonwork', p);
    p.confirm.mockRejectedValueOnce(new Error('synthetic'));
    expect(await confirmCloseCase(a.pin, 'idle', form(), p)).toBe('unknown');
    expect(await confirmCloseCase(a.pin, 'unknown', form(), p)).toBe('unknown');
    expect(p.confirm).toHaveBeenCalledExactlyOnceWith('nonwork', { organizationId: scope.organizationId, caseId, reviewId,
      proof, revision: null });
  });
});

describe('multi-office comparison on an assigned ticket', () => {
  const row = { day: '2099-06-10', workedSeconds: 32400 };
  it('only passes the selected organization and ticket to the authenticated read', async () => {
    const ports = { ...make(month), totals: vi.fn(async () => [row]) };
    const { pin, view } = await pinned('month', ports);
    expect(await readMultiOfficeTotals(pin, view, ports)).toEqual([row]);
    expect(ports.totals).toHaveBeenCalledWith({ organizationId: scope.organizationId, caseId });
    ports.workspace.mockResolvedValueOnce(scope).mockResolvedValueOnce({ ...scope, sessionId: reviewId });
    expect(await readMultiOfficeTotals(pin, view, ports)).toBeUndefined();
  });
  it('shows a confirmed zero after the same disclosure decision as worked days', async () => {
    const ports = make(month);
    const { pin, view } = await pinned('month', ports);
    const zero = { ...row, workedSeconds: 0 };
    expect(await readMultiOfficeTotals(pin, view, { ...ports, totals: async () => [zero] })).toEqual([zero]);
  });
  it('omits stale, duplicate, invalid or detailed responses', async () => {
    const ports = make(month);
    const { pin, view } = await pinned('month', ports);
    for (const data of [null, [], [row, row], [{ ...row, office: 'private' }], [{ ...row, day: '2099-05-31' }],
      [{ ...row, workedSeconds: -1 }], [{ ...row, workedSeconds: 86401 }]]) {
      expect(await readMultiOfficeTotals(pin, view, { ...ports, totals: async () => data })).toBeUndefined();
    }
  });
});
