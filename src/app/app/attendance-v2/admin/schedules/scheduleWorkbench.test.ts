import { describe, expect, it, vi } from 'vitest';
import { readScheduleEntry, readScheduleWorkbench, sendScheduleAction, type SchedulePorts } from './scheduleWorkbench';

const organizationId = '30100000-0000-4000-8000-000000000001';
const actorId = '30100000-0000-4000-8000-000000000002';
const sessionId = '30100000-0000-4000-8000-000000000003';
const proposalId = '30100000-0000-4000-8000-000000000004';
const reviewId = '30100000-0000-4000-8000-000000000005';
const day = '2026-06-24';
const sourcePin = 'a'.repeat(64);
const scope = { organizationId, actorId, sessionId };
const current = { kind: 'scheduled', intervals: [{ startSecond: 32400, endSecond: 39600 }] };
const card = { action: 'propose', grantVersion: 4, day, workerLabel: '合成職員', officeLabel: '合成事業所',
  current, previous: null, expectedPrevious: null, sourcePin };
const review = { action: 'confirm', grantVersion: 5, day, workerLabel: '合成職員', officeLabel: '合成事業所',
  current, previous: null, proposalId, reviewId, proposedAt: '2099-01-01T03:00:00Z',
  expiresAt: '2099-01-01T03:10:00Z', canReauthenticateWithPassword: true };
const mockPorts = (cards: unknown[] = [card]) => ({
  permitted: vi.fn(() => true),
  workspace: vi.fn(async (): Promise<unknown> => scope),
  admission: vi.fn(async (): Promise<unknown> => ({ day })),
  read: vi.fn(async (): Promise<unknown> => ({ day, cards })),
  propose: vi.fn(async (): Promise<unknown> => 'proposed'),
  proof: vi.fn(async (): Promise<unknown> => 'b'.repeat(43)),
  confirm: vi.fn(async (): Promise<unknown> => 'confirmed'),
}) satisfies SchedulePorts;
const form = (intent: 'propose' | 'confirm', password?: string) => {
  const f = new FormData();
  f.set('intent', intent);
  if (password) f.set('password', password);
  return f;
};

describe('ordinary schedule entry', () => {
  it('requires runtime ON, a current workspace, and explicit authorized admissions', async () => {
    const p = mockPorts();
    p.permitted.mockReturnValue(false);
    expect(await readScheduleEntry(p)).toBeNull();
    expect(await readScheduleWorkbench(p, day)).toBeNull();
    expect(p.workspace).not.toHaveBeenCalled();
    p.permitted.mockReturnValue(true);
    expect(await readScheduleEntry(p)).toEqual({ day, workspace: scope });
    expect(p.admission).toHaveBeenCalledTimes(2);
    expect(await readScheduleWorkbench(p, [day, day])).toBeNull();
    expect(await readScheduleWorkbench(p, day + '\n')).toBeNull();
    expect(p.read).not.toHaveBeenCalled();
  });

  it('does not return a root entry under a replacement session', async () => {
    const p = mockPorts();
    p.workspace.mockResolvedValueOnce(scope).mockResolvedValueOnce(scope)
      .mockResolvedValueOnce({ ...scope, sessionId: actorId });
    expect(await readScheduleEntry(p)).toBeNull();
  });

  it('withholds projections on a mid-read tenant or source change', async () => {
    const p = mockPorts();
    p.workspace.mockResolvedValueOnce(scope).mockResolvedValueOnce({ ...scope, organizationId: proposalId });
    expect(await readScheduleWorkbench(p, day)).toBeNull();
    p.read.mockResolvedValueOnce({ day, cards: [card] }).mockResolvedValueOnce({ day, cards: [{ ...card, sourcePin: 'c'.repeat(64) }] });
    expect(await readScheduleWorkbench(p, day)).toBeNull();
  });

  it('returns only the authorized display and keeps native pins out of view data', async () => {
    const p = mockPorts();
    const result = await readScheduleWorkbench(p, day);
    expect(result?.entries[0]?.card).toEqual({ action: 'propose', workerLabel: card.workerLabel, officeLabel: card.officeLabel,
      current, previous: null });
    p.read.mockResolvedValue({ day, cards: [{ ...card, current: { kind: 'scheduled', intervals: [
      { startSecond: 200, endSecond: 260 }, { startSecond: 230, endSecond: 275 },
    ] } }] });
    expect(await readScheduleWorkbench(p, day)).toBeNull();
  });
});

describe('ordinary version prepare and independent confirmation', () => {
  it('only proposes the exact retained V1 projection; does not confirm', async () => {
    const p = mockPorts();
    const pin = (await readScheduleWorkbench(p, day))!.entries[0]!.pin!;
    expect(await sendScheduleAction(p, pin, 'idle', form('propose'))).toBe('proposed');
    expect(p.propose).toHaveBeenCalledWith({ organizationId, day, grantVersion: 4, sourcePin, expectedPrevious: null });
    expect(p.proof).not.toHaveBeenCalled();
    expect(p.confirm).not.toHaveBeenCalled();
    expect(await sendScheduleAction(p, pin, 'proposed', form('propose'))).toBe('proposed');
    expect(p.propose).toHaveBeenCalledTimes(1);
  });

  it('on explicit denial, stale view, wrong action or wrong session holds before dispatch', async () => {
    const p = mockPorts();
    const pin = (await readScheduleWorkbench(p, day))!.entries[0]!.pin!;
    expect(await sendScheduleAction(p, pin, 'idle', form('confirm', 'synthetic'))).toBe('unavailable');
    p.workspace.mockResolvedValue({ ...scope, sessionId: proposalId });
    expect(await sendScheduleAction(p, pin, 'idle', form('propose'))).toBe('unavailable');
    p.workspace.mockResolvedValue(scope);
    p.read.mockResolvedValue({ day, cards: [{ ...card, sourcePin: 's'.repeat(64) }] });
    expect(await sendScheduleAction(p, pin, 'idle', form('propose'))).toBe('unavailable');
    expect(p.propose).not.toHaveBeenCalled();
    expect(p.proof).not.toHaveBeenCalled();
  });

  it('pins a separate proof to the proposal+review and checks for loss again after password verification', async () => {
    const p = mockPorts([review]);
    const pin = (await readScheduleWorkbench(p, day))!.entries[0]!.pin!;
    p.proof.mockImplementationOnce(async () => {
      p.read.mockResolvedValue({ day, cards: [] });
      return 'b'.repeat(43);
    });
    expect(await sendScheduleAction(p, pin, 'idle', form('confirm', 'synthetic'))).toBe('unavailable');
    expect(p.confirm).not.toHaveBeenCalled();
    p.read.mockResolvedValue({ day, cards: [review] });
    expect(await sendScheduleAction(p, pin, 'idle', form('confirm', 'synthetic'))).toBe('confirmed');
    expect(p.proof).toHaveBeenLastCalledWith('synthetic', { organizationId, decisionId: proposalId, reviewId });
    expect(p.confirm).toHaveBeenLastCalledWith({ organizationId, day, grantVersion: 5, proposalId,
      reviewId, proof: 'b'.repeat(43) });
  });

  it('does not retry an uncertain native confirmation and handles hold separately', async () => {
    const p = mockPorts([review]);
    const pin = (await readScheduleWorkbench(p, day))!.entries[0]!.pin!;
    p.confirm.mockResolvedValueOnce('held').mockRejectedValueOnce(new Error('connection ended'));
    expect(await sendScheduleAction(p, pin, 'idle', form('confirm', 'synthetic'))).toBe('unavailable');
    expect(await sendScheduleAction(p, pin, 'idle', form('confirm', 'synthetic'))).toBe('unknown');
    expect(await sendScheduleAction(p, pin, 'unknown', form('confirm', 'synthetic'))).toBe('unknown');
    expect(p.confirm).toHaveBeenCalledTimes(2);
  });
});
