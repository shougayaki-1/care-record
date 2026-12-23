import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page from './page';

const io = vi.hoisted(() => ({
  permitted: vi.fn(), readWorkspace: vi.fn(), readDay: vi.fn(), notFound: vi.fn(), redirect: vi.fn(),
}));
vi.mock('next/navigation', () => ({ notFound: io.notFound, redirect: io.redirect }));
vi.mock('./manualOwnEntryPorts', () => ({ manualOwnEntryPorts: io }));

const id = (n: number) => '21400000-5000-4000-8000-' + String(n).padStart(12, '0');
const testPage = (workDate?: string | string[]) => Page({ searchParams: Promise.resolve({ workDate }) });
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-06-01T00:00:00Z'));
  io.permitted.mockReturnValue(true);
  io.notFound.mockImplementation(() => { throw new Error('not found'); });
  io.redirect.mockImplementation(() => { throw new Error('trusted redirect'); });
  io.readWorkspace.mockResolvedValue({ organizationId: id(1), actorId: id(2), sessionId: id(3) });
  io.readDay.mockImplementation(async ({ workDate }: { workDate: string }) => ({
    status: 'ready', workDate, modeVersion: 1, grantVersion: 2, bindingVersion: 3,
    selectionRevision: 4, selectionHeadVersion: 5,
  }));
});
afterEach(() => vi.useRealTimers());

describe('cold manual date access route', () => {
  it('renders a usable day form even with no month loader or regular self-read provider', async () => {
    const html = renderToStaticMarkup(await testPage());
    expect(html).toContain('自分の勤務入力');
    expect(html).toContain('勤務日（日本時間）');
    expect(html).toContain('勤務日を開く');
    expect(html).toContain('max="2026-06-01"');
    expect(html).not.toContain('grantVersion');
    expect(io.readDay).toHaveBeenCalledExactlyOnceWith({ organizationId: id(1), workDate: '2026-06-01' });
  });

  it('redirects only to the authorized exact day; denied, future and ambiguous selections do not redirect', async () => {
    await expect(testPage('2026-05-30')).rejects.toThrow('trusted redirect');
    expect(io.redirect).toHaveBeenCalledExactlyOnceWith('/app/attendance-v2/me/manual/2026-05-30');
    io.readDay.mockResolvedValueOnce({ status: 'held' });
    await expect(testPage('2026-05-31')).rejects.toThrow('not found');
    await expect(testPage('2026-06-02')).rejects.toThrow('not found');
    await expect(testPage(['2026-05-31', '2026-06-01'])).rejects.toThrow('not found');
    expect(io.redirect).toHaveBeenCalledTimes(1);
    expect(io.readDay).toHaveBeenCalledTimes(2);
  });

  it('uses no auth or business read when the feature is off', async () => {
    io.permitted.mockReturnValue(false);
    await expect(testPage()).rejects.toThrow('not found');
    expect(io.redirect).not.toHaveBeenCalled();
    expect(io.readWorkspace).not.toHaveBeenCalled();
    expect(io.readDay).not.toHaveBeenCalled();
  });
});
