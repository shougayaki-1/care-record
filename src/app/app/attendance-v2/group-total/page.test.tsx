// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/attendance-v2/group-total/route';
import GroupTotalPage from './page';

const session = vi.hoisted(() => ({ rpc: vi.fn(), current: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not available'); } }));
vi.mock('../me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: session.current }));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: async () => session }));

const office = '28600000-0000-4000-8000-000000000010';
const release = '28600000-0000-4000-8000-000000000050';
const origin = 'https://fixture.invalid';
const path = '/api/attendance-v2/group-total';

function post(body: unknown, sender = origin) {
  return POST(new Request(origin + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', origin: sender }, body: JSON.stringify(body),
  }));
}

describe('fixed attendance totals', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    session.current.mockResolvedValue({ organizationId: office });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    cleanup();
  });

  it('rechecks the exact release when changing from live to cached results', async () => {
    session.rpc.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: { totalSeconds: 10801 } })
      .mockResolvedValueOnce({ data: null });
    vi.stubGlobal('fetch', (url: string, options: RequestInit) => {
      expect(url).toBe(path);
      expect(options.cache).toBe('no-store');
      return post(JSON.parse(String(options.body)));
    });
    render(await GroupTotalPage());
    fireEvent.change(screen.getByRole('textbox', { name: '集計ID' }), { target: { value: release } });
    fireEvent.click(screen.getByRole('button', { name: '集計を照会' }));
    await screen.findByText(/3時間0分1秒/);
    expect(session.rpc).toHaveBeenLastCalledWith('read_attendance_group_total', {
      p_org: office, p_release: release, p_operation: 'web',
    });
    fireEvent.click(screen.getByRole('button', { name: '作成済みの集計を確認' }));
    await screen.findByText(/集計を表示できません/);
    expect(session.rpc).toHaveBeenLastCalledWith('read_attendance_group_total', {
      p_org: office, p_release: release, p_operation: 'cache',
    });
    expect(screen.queryByText(/3時間0分1秒/)).toBeNull();
    expect(session.rpc).toHaveBeenCalledTimes(3);
  });

  it('exports only the authorized fixed metric and rejects data outside that projection', async () => {
    session.rpc.mockResolvedValueOnce({ data: { totalSeconds: 10800 } })
      .mockResolvedValueOnce({ data: { totalSeconds: 10800, count: 2 } });
    const download = await post({ release, operation: 'export' });
    expect(await download.text()).toBe('total_seconds\r\n10800\r\n');
    expect(download.headers.get('cache-control')).toBe('private, no-store');
    expect(session.rpc).toHaveBeenLastCalledWith('read_attendance_group_total', {
      p_org: office, p_release: release, p_operation: 'export',
    });
    const response = await post({ release, operation: 'api' });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ state: 'unavailable' });
  });

  it('distinguishes an authorized zero from a missing session or a failed read', async () => {
    session.rpc.mockResolvedValueOnce({ data: true }).mockResolvedValueOnce({ data: { totalSeconds: 0 } })
      .mockResolvedValueOnce({ data: { totalSeconds: 0 } }).mockResolvedValueOnce({ data: { totalSeconds: 0 } });
    render(await GroupTotalPage());
    fireEvent.change(screen.getByRole('textbox', { name: '集計ID' }), { target: { value: release } });
    const read = screen.getByRole('button', { name: '集計を照会' });
    fireEvent.click(read);
    await screen.findByText(/0時間0分0秒/);
    expect(await (await post({ release, operation: 'api' })).json()).toEqual({ totalSeconds: 0 });
    expect(await (await post({ release, operation: 'export' })).text()).toBe('total_seconds\r\n0\r\n');
    session.current.mockResolvedValueOnce(null);
    fireEvent.click(read);
    await screen.findByText(/集計を表示できません/);
    expect(screen.queryByText(/0時間0分0秒/)).toBeNull();
    expect(session.rpc).toHaveBeenCalledTimes(4);
    session.rpc.mockRejectedValueOnce(new Error('synthetic failure'));
    const failed = await post({ release, operation: 'cache' });
    expect(failed.status).toBe(404);
    expect(await failed.json()).toEqual({ state: 'unavailable' });
  });

  it('rejects arbitrary filters, mismatched origins and connector channels before querying', async () => {
    expect((await post({ release, operation: 'api', staff: release })).status).toBe(404);
    expect((await post({ release, operation: 'api' }, 'https://another.invalid')).status).toBe(404);
    expect((await post({ release, operation: 'mcp' })).status).toBe(404);
    expect(session.rpc).not.toHaveBeenCalled();
    session.rpc.mockResolvedValueOnce({ data: false });
    await expect(GroupTotalPage()).rejects.toThrow('not available');
    expect(session.rpc).toHaveBeenCalledExactlyOnceWith('has_attendance_total_access', { p_org: office });
  });
});
