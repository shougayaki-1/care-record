// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OwnCurrentScheduleWindow } from '@/features/attendance-v2/schedule/readOwnCurrentSchedule';
import OwnCurrentSchedulePage from './page';

const doubles = vi.hoisted(() => ({ runtime: vi.fn(), read: vi.fn(), workspace: vi.fn(), notFound: vi.fn(() => { throw new Error('not-found'); }) }));
vi.mock('next/navigation', () => ({ notFound: doubles.notFound }));
vi.mock('../me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceWorkspace: doubles.workspace }));
vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: doubles.runtime }));
vi.mock('@/features/attendance-v2/schedule/readOwnCurrentSchedule', () => ({ readOwnAttendanceV2CurrentSchedule: doubles.read }));

const organizationId = '00000000-0000-4000-8000-000000000001';
const actorId = '00000000-0000-4000-8000-000000000002';
const query = { month: '2028-02' };
const visible = {
  status: 'visible-current-plan',
  window: { fromDateJst: '2028-02-01', untilDateJstExclusive: '2028-03-01' },
  shifts: [], completeness: 'visible-own-current-rows-only',
  originalPublished: 'unavailable', formalScheduledTime: 'unavailable', advanceDesignation: 'unavailable',
} satisfies OwnCurrentScheduleWindow;
const route = (params: Record<string, string | string[] | undefined> = query) =>
  OwnCurrentSchedulePage({ searchParams: Promise.resolve(params) });

beforeEach(() => {
  vi.clearAllMocks();
  doubles.runtime.mockReturnValue(true);
  doubles.read.mockResolvedValue(visible);
  doubles.workspace.mockResolvedValue({ actorId, organizationId });
});
afterEach(cleanup);

describe('own current-schedule page', () => {
  it('does not start data work with runtime OFF or malformed and impersonated route inputs', async () => {
    doubles.runtime.mockReturnValueOnce(false);
    await expect(route()).rejects.toThrow('not-found');
    for (const params of [{ ...query, organizationId }, { ...query, month: ['one', 'two'] }, { ...query, month: '2028-13' },
      { ...query, staffId: 'not-a-self-selector' }, { ...query, month: '9999-12' }, { ...query, month: '0000-12' }]) {
      await expect(route(params)).rejects.toThrow('not-found');
    }
    expect(doubles.workspace).not.toHaveBeenCalled();
    expect(doubles.read).not.toHaveBeenCalled();
    doubles.workspace.mockResolvedValueOnce(null);
    await expect(route()).rejects.toThrow('not-found');
    expect(doubles.read).not.toHaveBeenCalled();
  });

  it('reads the bound JST month and distinguishes current plan from cancellation and formal schedules', async () => {
    doubles.read.mockResolvedValueOnce({
      ...visible, shifts: [{
        key: 'schedule-0', status: 'current-plan', segments: [{ startAt: '2028-02-29T08:00:00+09:00', endAt: '2028-02-29T09:00:00+09:00' }],
      }, {
        key: 'schedule-1', status: 'cancelled', segments: [{ startAt: '2028-02-29T12:00:00+09:00', endAt: '2028-02-29T13:00:00+09:00' }],
      }],
    });
    render(await route());
    expect(doubles.read).toHaveBeenCalledExactlyOnceWith({
      organizationId, fromDateJst: '2028-02-01', untilDateJstExclusive: '2028-03-01',
    }, { actorId, organizationId, readCurrent: doubles.workspace });
    expect(screen.getByRole('heading', { name: '本人の勤務予定' })).toBeTruthy();
    const active = screen.getByRole('region', { name: '現行の予定' });
    const cancelled = screen.getByRole('region', { name: '取消済み' });
    expect(within(active).getAllByRole('listitem')).toHaveLength(1);
    expect(within(cancelled).getAllByRole('listitem')).toHaveLength(1);
    expect(within(cancelled).getByText('現在の予定には含みません。')).toBeTruthy();
    expect(active.querySelector('time')?.getAttribute('datetime')).toBe('2028-02-29T08:00:00+09:00');
    expect(screen.getByText(/実績・当初確定版・正式所定ではありません/)).toBeTruthy();
    expect(screen.getByText('表示時刻は予定区間です。適用日・登録日時・当初の版は確認できません。')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /確定|取消する|保存/ })).toBeNull();
  });

  it('allows keyboard labelled month selection and previous/next navigation without changing workspace or fetching another month', async () => {
    render(await route());
    const form = screen.getByRole('form', { name: '対象月の選択' }) as HTMLFormElement;
    const month = within(form).getByLabelText(/^対象月(?:\s*\*)?$/, { selector: 'input' }) as HTMLInputElement;
    expect(month.type).toBe('month');
    expect(month.value).toBe('2028-02');
    expect(month.required).toBe(true);
    expect(form.getAttribute('method')).toBe('get');
    expect(form.querySelector('input[type=hidden]')).toBeNull();
    expect(document.body.innerHTML).not.toContain(organizationId);
    expect(document.body.innerHTML).not.toContain(actorId);
    expect(within(form).getByRole('button', { name: '選んだ月を表示' }).getAttribute('type')).toBe('submit');
    const nav = screen.getByRole('navigation', { name: '前後の月' });
    expect(within(nav).getByRole('link', { name: '前月（2028-01）' }).getAttribute('href'))
      .toBe('/app/attendance-v2/current-schedule?month=2028-01');
    expect(within(nav).getByRole('link', { name: '翌月（2028-03）' }).getAttribute('href'))
      .toBe('/app/attendance-v2/current-schedule?month=2028-03');
    expect(doubles.read).toHaveBeenCalledTimes(1);
  });

  it('handles year rollover and omits links beyond representable months', async () => {
    const december = await route({ ...query, month: '2028-12' });
    const { rerender } = render(december);
    expect(screen.getByRole('link', { name: '翌月（2029-01）' })).toBeTruthy();
    expect(doubles.read).toHaveBeenLastCalledWith({
      organizationId, fromDateJst: '2028-12-01', untilDateJstExclusive: '2029-01-01',
    }, { actorId, organizationId, readCurrent: doubles.workspace });
    rerender(await route({ ...query, month: '1000-01' }));
    expect(screen.queryByRole('link', { name: /前月/ })).toBeNull();
    rerender(await route({ ...query, month: '9999-11' }));
    expect(screen.queryByRole('link', { name: /翌月/ })).toBeNull();
  });

  it('opens the static entry link on the current JST month without needing a URL scope', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2028-02-29T15:00:00.000Z'));
      render(await route({}));
      expect(doubles.read).toHaveBeenCalledExactlyOnceWith({
        organizationId, fromDateJst: '2028-03-01', untilDateJstExclusive: '2028-04-01',
      }, { actorId, organizationId, readCurrent: doubles.workspace });
      expect(screen.getByText('2028年3月（日本時間）')).toBeTruthy();
      expect(document.body.innerHTML).not.toContain(organizationId);
    } finally { vi.useRealTimers(); }
  });

  it('renders no stale rows or identity if the authenticated workspace is replaced before display', async () => {
    const another = '00000000-0000-4000-8000-000000000003';
    doubles.workspace.mockResolvedValueOnce({ actorId, organizationId }).mockResolvedValueOnce({ actorId, organizationId: another });
    doubles.read.mockImplementationOnce(async (_selection, bound) => {
      const reloaded = await bound.readCurrent();
      expect(reloaded).toStrictEqual({ actorId, organizationId: another });
      return { status: 'unavailable' };
    });
    render(await route());
    expect(doubles.workspace).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status').textContent).toContain('予定を表示できません');
    expect(screen.queryByRole('listitem')).toBeNull();
    expect(document.body.innerHTML).not.toMatch(new RegExp(`${actorId}|${organizationId}|${another}`));
  });

  it('shows an unavailable read separately from an RLS-visible empty month', async () => {
    doubles.read.mockResolvedValueOnce({ status: 'unavailable' });
    const { rerender } = render(await route());
    expect(screen.getByRole('status').textContent).toContain('予定を表示できません');
    expect(screen.queryByText('表示できる予定はありません')).toBeNull();
    rerender(await route());
    expect(screen.getByRole('status').textContent).toContain('表示できる予定はありません');
    expect(screen.getByText(/予定が存在しないことを示すものではありません/)).toBeTruthy();
  });
});
