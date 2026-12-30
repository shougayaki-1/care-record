// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { rangeDays } from '@/features/attendance-v2/holidays/holidayCalendarContract';
import OwnHolidayCalendarPage from './page';

const ports = vi.hoisted(() => ({
  permitted: vi.fn(), workspace: vi.fn(), admission: vi.fn(), read: vi.fn(),
}));
vi.mock('next/navigation', () => ({ notFound: () => { throw new Error('not-found'); } }));
vi.mock('./ownHolidayCalendarPorts', () => ({ ownHolidayCalendarPorts: ports }));

const month = '2027-02';
const admission = { month, modeVersion: 1, grantVersion: 2 };
const dates = rangeDays({ from: '2027-02-01', until: '2027-03-01' });
const days = dates.map((day, index) => {
  if (index >= 4) return { day, row: null, version: null, recordedAt: null, confirmedAt: null, adjustment: null };
  // Before both substitute dates, or after the original duty on February 3 JST.
  const timestamp = index < 2 ? '2027-01-30T15:30:00Z' : '2027-02-03T15:30:00Z';
  return {
    day, version: 7, recordedAt: timestamp, confirmedAt: timestamp,
    row: { day, basis: 'rule_designation', statutoryHoliday: index % 2 === 0,
      scheduledHoliday: false, publicHoliday: false, officeHoliday: false, specialPremiumDay: false },
    adjustment: { kind: index < 2 ? 'predesignated_substitute' : 'retroactive_rest',
      role: index % 2 === 0 ? 'original' : 'replacement', decidedAt: timestamp },
  };
});
const reply = { month, calendarStatus: 'held', days };
const page = () => OwnHolidayCalendarPage({ searchParams: Promise.resolve({ month }) });

beforeEach(() => {
  vi.resetAllMocks();
  ports.permitted.mockReturnValue(true);
  ports.workspace.mockResolvedValue({
    organizationId: '35010000-0000-4000-8000-000000000001', actorId: '35010000-0000-4000-8000-000000000002',
    sessionId: '35010000-0000-4000-8000-000000000003',
  });
  ports.admission.mockResolvedValue(admission);
  ports.read.mockResolvedValue(reply);
});
afterEach(cleanup);

it('filters the admitted month by masked role and missing days without re-reading or pairing dates', async () => {
  render(await page());
  expect(screen.getByRole('button', { name: '全日（28日）' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '振替・代休（4日）' }));
  expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(4);
  expect(screen.getAllByText(/版 7 ／ 確定 2027\/01\/31 0:30/)).toHaveLength(2);
  expect(screen.getAllByText(/版 7 ／ 確定 2027\/02\/04 0:30/)).toHaveLength(2);
  for (const [role, flag] of [
    ['事前振替（原日）', 'すべて非該当'], ['事前振替（変更先）', '法定休日'],
    ['事後代休（原日）', '法定休日'], ['事後代休（変更先）', 'すべて非該当'],
  ]) expect(screen.getByText(role).parentElement?.textContent).toContain(flag);
  expect(screen.getByRole('link', { name: '2027-02-01の実働を確認' }).getAttribute('href'))
    .toBe('/app/attendance-v2/me/actuals?month=2027-02&date=2027-02-01');
  fireEvent.click(screen.getByRole('button', { name: '法定休日（2日）' }));
  expect(screen.getAllByRole('heading', { level: 3 }).map(node => node.textContent)).toEqual(['2027-02-02', '2027-02-03']);
  expect(screen.getByRole('link', { name: '2027-02-03の実働を確認' }).getAttribute('href'))
    .toBe('/app/attendance-v2/me/actuals?month=2027-02&date=2027-02-03');
  fireEvent.click(screen.getByRole('button', { name: '未確定（24日）' }));
  expect(screen.queryByRole('link', { name: /の実働を確認/ })).toBeNull();
  expect(screen.getAllByText('未確定')).toHaveLength(24);
  expect(screen.queryByText(/版 7/)).toBeNull();
  expect(screen.getByText(/現在の法定判定や給与は確定できません/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '全日（28日）' }));
  expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(28);
  expect(ports.read).toHaveBeenCalledTimes(2);
  expect(document.body.innerHTML).not.toContain('35010000-');
});

it('does not expose a calendar when disabled or the second admission changes', async () => {
  ports.permitted.mockReturnValueOnce(false);
  await expect(page()).rejects.toThrow('not-found');
  expect(ports.read).not.toHaveBeenCalled();
  ports.admission.mockResolvedValueOnce(admission).mockResolvedValueOnce({ ...admission, grantVersion: 3 });
  await expect(page()).rejects.toThrow('not-found');
});

it('keeps a held month visible when no adjustment is available', async () => {
  ports.read.mockResolvedValue({ ...reply, days: days.map(day => ({ ...day, adjustment: null })) });
  render(await page());
  fireEvent.click(screen.getByRole('button', { name: '振替・代休（0日）' }));
  expect(screen.getByRole('status').textContent).toContain('表示中の休日暦に該当する日はありません');
  expect(screen.getByText(/現在の法定判定や給与は確定できません/)).toBeTruthy();
  expect(screen.getByRole('button', { name: '未確定（24日）' })).toBeTruthy();
});

it('does not infer statutory holidays from public or scheduled holidays in the history', async () => {
  ports.read.mockResolvedValue({ ...reply, days: days.map(day => day.row ? {
    ...day, adjustment: null,
    row: { ...day.row, statutoryHoliday: false, publicHoliday: true, scheduledHoliday: true },
  } : day) });
  render(await page());
  expect(screen.getAllByText('所定休日 / 祝日')).toHaveLength(4);
  expect(screen.getByRole('button', { name: '法定休日（0日）' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /の実働を確認/ })).toBeNull();
});

it('carries the selected filter, never a paired date, across separately admitted months', async () => {
  ports.read.mockResolvedValue({ ...reply, days: days.map((d, i) => i ? { ...d, adjustment: null } : d) });
  const { rerender } = render(await page());
  fireEvent.click(screen.getByRole('button', { name: '振替・代休（1日）' }));
  expect(screen.getByText(/原日1日、変更先0日/)).toBeTruthy();
  const form = screen.getByRole('button', { name: '対象月を開く' }).closest('form')!;
  fireEvent.change(form.querySelector('input[name="month"]')!, { target: { value: '2027-03' } });
  const search = Object.fromEntries(new FormData(form)) as Record<string, string>;
  expect(search).toEqual({ month: '2027-03', filter: 'adjusted' });
  expect(ports.read).toHaveBeenCalledTimes(2);

  const march = rangeDays({ from: '2027-03-01', until: '2027-04-01' }).map((day, i) =>
    i ? { ...days[4], day } : { ...days[1], day, row: { ...days[1].row, day } });
  ports.admission.mockResolvedValue({ ...admission, month: '2027-03', grantVersion: 5 });
  ports.read.mockResolvedValue({ ...reply, month: '2027-03', days: march });
  rerender(await OwnHolidayCalendarPage({ searchParams: Promise.resolve(search) }));
  expect(screen.getByRole('button', { name: '振替・代休（1日）' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByText(/原日0日、変更先1日/)).toBeTruthy();
  expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(1);
  expect(screen.getByRole('link', { name: '2027-03-01の実働を確認' }).getAttribute('href'))
    .toBe('/app/attendance-v2/me/actuals?month=2027-03&date=2027-03-01');
  expect(document.body.innerHTML).not.toContain('2027-02-01');
  expect(ports.read).toHaveBeenCalledTimes(4);
  expect(ports.read).toHaveBeenLastCalledWith({
    organizationId: '35010000-0000-4000-8000-000000000001', periodStart: '2027-03-01', modeVersion: 1, grantVersion: 5,
  });
});

it.each([{ filter: 'constructor' }, { filter: ['adjusted', 'missing'] }])('ignores unsupported display choices %j', async params => {
  render(await OwnHolidayCalendarPage({ searchParams: Promise.resolve({ month, ...params }) }));
  expect(screen.getByRole('button', { name: '全日（28日）' }).getAttribute('aria-pressed')).toBe('true');
  expect(document.querySelector('input[name="filter"]')).toBeNull();
});

it('restores the chosen class and preserves overlapping holiday labels without inferring statutory status', async () => {
  ports.read.mockResolvedValue({ ...reply, days: days.map((day, i) => day.row ? {
    ...day, adjustment: null, row: { ...day.row, statutoryHoliday: false, scheduledHoliday: i < 2,
      publicHoliday: i === 0, officeHoliday: i === 1, specialPremiumDay: i === 0 },
  } : day) });
  render(await OwnHolidayCalendarPage({ searchParams: Promise.resolve({ month, filter: 'public' }) }));
  const button = screen.getByRole('button', { name: '祝日（1日）' });
  expect(button.closest('details')?.open).toBe(true);
  expect(button.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getAllByRole('heading', { level: 3 }).map(el => el.textContent)).toEqual([dates[0]]);
  expect(screen.getByText('所定休日 / 祝日 / 特別割増日')).toBeTruthy();
  expect(screen.queryByRole('link', { name: /の実働を確認/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '事業所休日（1日）' }));
  expect(screen.getByText('所定休日 / 事業所休日')).toBeTruthy();
  const form = screen.getByRole('button', { name: '対象月を開く' }).closest('form')!;
  expect(new FormData(form).get('filter')).toBe('office');
  expect(ports.read).toHaveBeenCalledTimes(2);
});
