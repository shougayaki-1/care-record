// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { OwnCurrentScheduleCard } from './OwnCurrentScheduleCard';
import type { OwnCurrentScheduleSegment, OwnCurrentScheduleWindow } from './ownCurrentSchedule';

afterEach(cleanup);

const empty: Extract<OwnCurrentScheduleWindow, { status: 'visible-current-plan' }> = {
  status: 'visible-current-plan',
  window: { fromDateJst: '2028-02-01', untilDateJstExclusive: '2028-03-01' },
  segments: [],
};

const utc = (date: string) => new Date(date).toISOString().replace('.000Z', '.000000Z');
const segment = (start: string, stop: string, status: OwnCurrentScheduleSegment['status'] = 'current-plan') => ({
  status, startAt: utc(start), endAt: utc(stop),
});

describe('own current schedule calendar display', () => {
  it('groups by JST, orders distinct segments and separates cancelled plans', () => {
    const first = segment('2028-02-28T20:00:00+09:00', '2028-02-28T21:00:00+09:00');
    const second = segment('2028-02-28T23:00:00Z', '2028-02-29T00:00:00Z');
    const third = segment('2028-02-29T17:00:00+09:00', '2028-02-29T18:00:00+09:00');
    render(<OwnCurrentScheduleCard view={{ ...empty, segments: [
      third, second, first, segment('2028-02-29T09:00:00+09:00', '2028-02-29T10:00:00+09:00', 'cancelled'),
    ] }} />);
    const plan = within(screen.getByRole('region', { name: '現行の予定' }));
    expect(plan.getAllByRole('heading', { level: 4 }).map(h => h.textContent)).toEqual(['2月28日(月)', '2月29日(火)']);
    expect(plan.getAllByRole('listitem').map(item => item.querySelector('time')?.getAttribute('datetime')))
      .toEqual([first.startAt, second.startAt, third.startAt]);
    expect(within(screen.getByRole('region', { name: '取消済み' })).getAllByRole('listitem')).toHaveLength(1);
  });

  it('shows clipped month boundaries once, without totals or neighbor detail', () => {
    const incoming = segment('2028-02-01T00:00:00+09:00', '2028-02-01T02:00:00+09:00');
    const outgoing = segment('2028-02-29T23:30:00+09:00', '2028-03-01T00:00:00+09:00');
    render(<OwnCurrentScheduleCard view={{ ...empty, segments: [incoming, outgoing] }} />);
    const view = within(screen.getByRole('region', { name: '現行の予定' }));
    expect(view.getAllByRole('heading', { level: 4 }).map(h => h.textContent)).toEqual(['2月1日(火)', '2月29日(火)']);
    const entries = view.getAllByRole('listitem');
    expect(entries).toHaveLength(2);
    expect(entries[0].querySelector('time')?.getAttribute('datetime')).toBe(incoming.startAt);
    expect(entries[1].querySelectorAll('time')[1].getAttribute('datetime')).toBe(outgoing.endAt);
    expect(screen.queryByText(/合計|正式所定:/)).toBeNull();
  });

  it('treats a malformed or out-of-window projection as unknown, not as no plans', () => {
    render(<OwnCurrentScheduleCard view={{ ...empty, segments: [
      segment('2028-01-31T23:00:00+09:00', '2028-02-01T00:00:00+09:00'),
    ] }} />);
    expect(screen.getByRole('status').textContent).toContain('予定を表示できません');
    expect(screen.queryByText('表示できる予定はありません')).toBeNull();
  });

  it('does not equate a valid empty month with no actual work', () => {
    render(<OwnCurrentScheduleCard view={empty} />);
    expect(screen.getByRole('status').textContent).toContain('表示できる予定はありません');
    expect(screen.getByText(/勤務や予定が存在しないことを示すものではありません/)).toBeTruthy();
  });
});

it('shows the interval before a plan on the selected day without counting cancelled or nested rows as work', () => {
  const span = (startAt: string, endAt: string, status: OwnCurrentScheduleSegment['status'] = 'current-plan') =>
    ({ status, startAt, endAt });
  const view = { ...empty, segments: [
    span('2028-02-26T13:00:00.000000Z', '2028-02-26T17:00:00.900000Z'), // 22:00 to 02:00:00.9 JST
    span('2028-02-26T16:45:00.000000Z', '2028-02-26T17:00:00.000000Z'), // nested
    span('2028-02-26T17:01:00.000000Z', '2028-02-26T22:59:59.000000Z', 'cancelled'),
    span('2028-02-26T23:00:01.000000Z', '2028-02-26T23:30:00.000000Z'),
  ] };
  const { rerender } = render(<OwnCurrentScheduleCard view={view} date="2028-02-27" />);
  const details = screen.getByText('この日に始まる予定の直前の空き時間').closest('details')!;
  expect(details.textContent).toContain('6時間0.1秒');
  expect(details.textContent).toContain('実際の休息時間や勤務間隔の基準を満たすかは判定していません');
  expect(details.querySelectorAll('li')).toHaveLength(1);
  rerender(<OwnCurrentScheduleCard view={view} />);
  expect(screen.queryByText('この日に始まる予定の直前の空き時間')).toBeNull();
});
