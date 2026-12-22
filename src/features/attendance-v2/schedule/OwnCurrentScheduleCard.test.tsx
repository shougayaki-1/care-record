// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { OwnCurrentScheduleCard } from './OwnCurrentScheduleCard';
import type { OwnCurrentScheduleWindow } from './readOwnCurrentSchedule';

afterEach(cleanup);

const empty: Extract<OwnCurrentScheduleWindow, { status: 'visible-current-plan' }> = {
  status: 'visible-current-plan',
  window: { fromDateJst: '2028-02-01', untilDateJstExclusive: '2028-03-01' },
  shifts: [], completeness: 'visible-own-current-rows-only',
  originalPublished: 'unavailable', formalScheduledTime: 'unavailable', advanceDesignation: 'unavailable',
};

const segment = (startAt: string, endAt: string) => ({ startAt, endAt });

describe('own current schedule calendar display', () => {
  it('groups visible segments by JST, orders separate parent shifts by time and preserves scheduled source timestamps', () => {
    render(<OwnCurrentScheduleCard view={{ ...empty, shifts: [
      { key: 'source-1', status: 'current-plan', segments: [segment('2028-02-29T17:00:00+09:00', '2028-02-29T18:00:00+09:00')] },
      { key: 'source-2', status: 'current-plan', segments: [
        segment('2028-02-28T23:00:00Z', '2028-02-29T00:00:00Z'),
        segment('2028-02-28T20:00:00+09:00', '2028-02-28T21:00:00+09:00'),
      ] },
      { key: 'source-3', status: 'cancelled', segments: [segment('2028-02-29T09:00:00+09:00', '2028-02-29T10:00:00+09:00')] },
    ] }} />);
    const plan = within(screen.getByRole('region', { name: '現行の予定' }));
    expect(plan.getAllByRole('heading', { level: 4 }).map(h => h.textContent)).toEqual(['2月28日(月)', '2月29日(火)']);
    expect(plan.getAllByRole('listitem').map(item => item.querySelector('time')?.getAttribute('datetime'))).toEqual([
      '2028-02-28T20:00:00+09:00', '2028-02-28T23:00:00Z', '2028-02-29T17:00:00+09:00',
    ]);
    expect(within(screen.getByRole('region', { name: '取消済み' })).getAllByRole('listitem')).toHaveLength(1);
    expect(document.body.textContent).not.toContain('source-');
  });

  it('shows a night shift once where it first touches the selected month without counting or clipping elapsed time', () => {
    render(<OwnCurrentScheduleCard view={{ ...empty, shifts: [
      { key: 'prior', status: 'current-plan', segments: [
        segment('2028-01-31T23:30:00+09:00', '2028-02-01T02:00:00+09:00'),
      ] },
      { key: 'next', status: 'current-plan', segments: [
        segment('2028-02-29T23:30:00+09:00', '2028-03-01T01:15:00+09:00'),
      ] },
      { key: 'exact-boundary', status: 'current-plan', segments: [
        segment('2028-02-29T23:45:00+09:00', '2028-03-01T00:00:00+09:00'),
      ] },
    ] }} />);
    const view = within(screen.getByRole('region', { name: '現行の予定' }));
    expect(view.getAllByRole('heading', { level: 4 }).map(h => h.textContent)).toEqual(['2月1日(火)', '2月29日(火)']);
    expect(view.getAllByRole('listitem')).toHaveLength(3);
    expect(view.getAllByText('前の月から継続')).toHaveLength(1);
    expect(view.getAllByText('翌月に継続')).toHaveLength(1);
    expect(view.getAllByRole('listitem')[0].querySelector('time')?.getAttribute('datetime')).toBe('2028-01-31T23:30:00+09:00');
    expect(screen.queryByText(/合計|正式所定:/)).toBeNull();
  });

  it('treats a malformed or out-of-window projection as unknown, not as no plans', () => {
    render(<OwnCurrentScheduleCard view={{ ...empty, shifts: [{
      key: 'out-of-window', status: 'current-plan', segments: [
        segment('2028-01-31T23:00:00+09:00', '2028-02-01T00:00:00+09:00'),
      ],
    }] }} />);
    expect(screen.getByRole('status').textContent).toContain('予定を表示できません');
    expect(screen.queryByText('表示できる予定はありません')).toBeNull();
  });
});
