import { describe, expect, it, vi } from 'vitest';
import { readOwnConfirmedSchedule, type OwnConfirmedSchedulePorts } from './ownConfirmedSchedule';

const organizationId = '30300000-0000-4000-8000-000000000001';
const actorId = '30300000-0000-4000-8000-000000000002';
const sessionId = '30300000-0000-4000-8000-000000000003';
const d = '2026-06-21';
const month = '2026-06';
const w = { organizationId, actorId, sessionId };
const latest = { version: 2, plan: { kind: 'cancelled', intervals: [] },
  proposedAt: '2026-06-21T01:00:00Z', confirmedAt: '2026-06-21T01:02:00Z' };
const original = { version: 1, plan: { kind: 'scheduled', intervals: [{ startSecond: 32400, endSecond: 36000 }] },
  proposedAt: '2026-06-20T01:00:00Z', confirmedAt: '2026-06-20T01:02:00Z' };
const row = { day: d, latest, original };
const req = { month, modeVersion: 1, grantVersion: 2 };
const ports = () => ({
  enabled: vi.fn(() => true),
  workspace: vi.fn(async (): Promise<unknown> => w),
  admission: vi.fn(async (): Promise<unknown> => req),
  read: vi.fn(async (): Promise<unknown> => ({ month, dates: [row] })),
}) satisfies OwnConfirmedSchedulePorts;

describe('employee own confirmed schedule view', () => {
  it('maps original and later cancellation as separate closed snapshots', async () => {
    const p = ports();
    expect(await readOwnConfirmedSchedule(p, month)).toEqual({ month, dates: [row] });
    expect(p.read).toHaveBeenCalledWith({ ...req, organizationId });
    expect(p.read).toHaveBeenCalledTimes(2);
  });
  it('denies nonrequested month, newer admission pin, or switched workspace', async () => {
    const p = ports();
    expect(await readOwnConfirmedSchedule(p, '2026-07')).toBeNull();
    expect(p.read).not.toHaveBeenCalled();
    p.admission.mockResolvedValueOnce(req).mockResolvedValueOnce({ ...req, grantVersion: 3 });
    expect(await readOwnConfirmedSchedule(p, month)).toBeNull();
    p.workspace.mockResolvedValueOnce(w).mockResolvedValueOnce({ ...w, sessionId: actorId });
    expect(await readOwnConfirmedSchedule(p, month)).toBeNull();
  });
  it('refuses nonminimal payload or overlapping times rather than dropping rows', async () => {
    const p = ports();
    p.read.mockResolvedValue({ month, dates: [{ ...row, clientLabel: 'not a scheduled plan field' }] });
    expect(await readOwnConfirmedSchedule(p, month)).toBeNull();
    p.read.mockResolvedValue({ month, dates: [{ ...row, latest: { ...latest, plan: { kind: 'scheduled', intervals: [
      { startSecond: 12, endSecond: 50 }, { startSecond: 40, endSecond: 60 },
    ] } } }] });
    expect(await readOwnConfirmedSchedule(p, month)).toBeNull();
  });
  it('blocks OFF before any workspace or database read', async () => {
    const p = ports();
    p.enabled.mockReturnValue(false);
    expect(await readOwnConfirmedSchedule(p)).toBeNull();
    expect(p.workspace).not.toHaveBeenCalled();
    expect(p.admission).not.toHaveBeenCalled();
  });
});
