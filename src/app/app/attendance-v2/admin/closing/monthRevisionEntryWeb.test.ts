import { describe, expect, it, vi } from 'vitest';
import { readMonthRevisionEntry } from './monthRevisionEntryWeb';

const now = new Date('2026-07-01T00:00:00+09:00');
const authorized = { status: 'ready', month: '2026-04' };
const workspace = { actorId: 'actor-a', organizationId: 'org-a', sessionId: 'session-a' };
const makePorts = () => ({
  permitted: vi.fn(() => true),
  readWorkspace: vi.fn(async () => workspace as typeof workspace | null),
  readEntry: vi.fn(async (org: string) => { void org; return authorized as unknown; }),
});
describe('dedicated month revision entry', () => {
  it('admits an older authorized month without consuming any case identifier', async () => {
    const ports = makePorts();
    expect(await readMonthRevisionEntry(ports, now)).toBe('2026-04');
    expect(ports.readEntry.mock.calls).toEqual([['org-a'], ['org-a']]);
  });
  it('rejects disabled runtime or no session before any protected query', async () => {
    const disabled = makePorts();
    disabled.permitted.mockReturnValue(false);
    expect(await readMonthRevisionEntry(disabled, now)).toBeNull();
    expect(disabled.readWorkspace).not.toHaveBeenCalled();
    const anonymous = makePorts();
    anonymous.readWorkspace.mockResolvedValue(null);
    expect(await readMonthRevisionEntry(anonymous, now)).toBeNull();
    expect(anonymous.readEntry).not.toHaveBeenCalled();
  });
  it('rejects current/future month, excess fields, malformed and held receipts', async () => {
    for (const value of [null, { ...authorized, month: '2026-07' }, { ...authorized, month: '2026-13' },
      { ...authorized, caseId: 'forbidden' }, { ...authorized, status: 'held' }, { ...authorized, month: '2026-04\n' }]) {
      const ports = makePorts();
      ports.readEntry.mockResolvedValue(value);
      expect(await readMonthRevisionEntry(ports, now)).toBeNull();
    }
  });
  it('discards a receipt changed by revocation, runtime stop, month change or workspace switch', async () => {
    const revoked = makePorts();
    revoked.readEntry.mockResolvedValueOnce(authorized).mockResolvedValueOnce(null);
    expect(await readMonthRevisionEntry(revoked, now)).toBeNull();
    const changed = makePorts();
    changed.readEntry.mockResolvedValueOnce(authorized).mockResolvedValueOnce({ ...authorized, month: '2026-05' });
    expect(await readMonthRevisionEntry(changed, now)).toBeNull();
    const switched = makePorts();
    switched.readWorkspace.mockResolvedValueOnce(workspace).mockResolvedValueOnce({ ...workspace, organizationId: 'org-b' });
    expect(await readMonthRevisionEntry(switched, now)).toBeNull();
    expect(switched.readEntry).toHaveBeenCalledTimes(1);
    const stopped = makePorts();
    stopped.readEntry.mockImplementationOnce(async () => { stopped.permitted.mockReturnValue(false); return authorized; });
    expect(await readMonthRevisionEntry(stopped, now)).toBeNull();
  });
});
