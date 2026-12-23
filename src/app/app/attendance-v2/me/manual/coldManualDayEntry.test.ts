import { describe, expect, it, vi } from 'vitest';
import { MANUAL_DAY_ENTRY, resolveColdManualDayEntry } from './coldManualDayEntry';

const uuid = (n: number) => '21400000-5000-4000-8000-' + String(n).padStart(12, '0');
const scope = { organizationId: uuid(1), actorId: uuid(2), sessionId: uuid(3) };
const jstMidnight = new Date('2026-05-31T15:00:00Z');
const ready = (workDate: string) => ({
  status: 'ready', workDate, modeVersion: 1, grantVersion: 2, bindingVersion: 3,
  selectionRevision: 4, selectionHeadVersion: 5,
});
const fixture = () => ({
  permitted: vi.fn(() => true),
  readWorkspace: vi.fn(async (): Promise<unknown> => scope),
  readDay: vi.fn(async ({ workDate }: { workDate: string }): Promise<unknown> => ready(workDate)),
});

describe('cold worker date selection independent of a month snapshot', () => {
  it('shows only a neutral selector for a currently admitted worker on the current JST day', async () => {
    const ports = fixture();
    await expect(resolveColdManualDayEntry(undefined, ports, jstMidnight)).resolves.toEqual({
      state: 'choose', today: '2026-06-01',
    });
    expect(ports.readDay).toHaveBeenCalledExactlyOnceWith({ organizationId: scope.organizationId, workDate: '2026-06-01' });
    expect(ports.readWorkspace).toHaveBeenCalledTimes(2);
    await expect(resolveColdManualDayEntry(undefined, ports, new Date(jstMidnight.getTime() - 1)))
      .resolves.toEqual({ state: 'choose', today: '2026-05-31' });
  });

  it('redirects a single chosen day using that day’s own authorization, not current-month entitlement', async () => {
    const ports = fixture();
    const workDate = '2026-05-15';
    await expect(resolveColdManualDayEntry(workDate, ports, jstMidnight)).resolves.toEqual({
      state: 'open', href: `${MANUAL_DAY_ENTRY}/${workDate}`,
    });
    expect(ports.readDay).toHaveBeenCalledExactlyOnceWith({ organizationId: scope.organizationId, workDate });
  });

  it('does not look up a session or business row for a future, impossible, repeated, or arbitrary date', async () => {
    const ports = fixture();
    for (const invalid of ['2026-06-02', '2026-04-31', '', '//wrong.invalid', '2026-05-31/../other', ['2026-05-31']]) {
      await expect(resolveColdManualDayEntry(invalid, ports, jstMidnight)).resolves.toEqual({ state: 'unavailable' });
    }
    expect(ports.readWorkspace).not.toHaveBeenCalled();
    expect(ports.readDay).not.toHaveBeenCalled();
  });

  it('masks unauthorized, uncertain, other-day and held results, including when feature stops', async () => {
    const ports = fixture();
    for (const response of [{ status: 'denied' }, { status: 'held' }, undefined, ready('2026-05-09'),
      { status: 'submitted', workDate: '2026-06-01', decisionState: 'unknown' }]) {
      ports.readDay.mockResolvedValueOnce(response);
      await expect(resolveColdManualDayEntry(undefined, ports, jstMidnight)).resolves.toEqual({ state: 'unavailable' });
    }
    ports.readDay.mockImplementationOnce(async () => {
      ports.permitted.mockReturnValue(false);
      return ready('2026-06-01');
    });
    await expect(resolveColdManualDayEntry(undefined, ports, jstMidnight)).resolves.toEqual({ state: 'unavailable' });
    ports.readDay.mockClear();
    await expect(resolveColdManualDayEntry(undefined, ports, jstMidnight)).resolves.toEqual({ state: 'unavailable' });
    expect(ports.readDay).not.toHaveBeenCalled();
  });

  it('only established current submission status can enter readback; workspace change suppresses the path', async () => {
    const ports = fixture();
    const date = '2026-06-01';
    ports.readDay.mockResolvedValue({ status: 'submitted', workDate: date, decisionState: 'pending' });
    await expect(resolveColdManualDayEntry(date, ports, jstMidnight)).resolves.toEqual({
      state: 'open', href: `${MANUAL_DAY_ENTRY}/${date}`,
    });
    ports.readWorkspace.mockResolvedValueOnce(scope).mockResolvedValueOnce({ ...scope, sessionId: uuid(6) });
    await expect(resolveColdManualDayEntry(date, ports, jstMidnight)).resolves.toEqual({ state: 'unavailable' });
  });
});
