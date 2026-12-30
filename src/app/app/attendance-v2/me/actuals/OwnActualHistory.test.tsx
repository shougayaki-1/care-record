// @vitest-environment jsdom
import { cleanup, render, within } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { SelfVerifiedDay } from '@/features/attendance-v2/self-actuals/selfVerifiedActuals';
import { OwnActualHistory } from './OwnActualHistory';

const days: SelfVerifiedDay[] = [
  { date: '2028-02-25', state: 'verified-work', seconds: 3_600, previousApprovedSeconds: 7_200 },
  { date: '2028-02-26', state: 'pending', seconds: 3_601, previousApprovedSeconds: 3_600 },
  { date: '2028-02-27', state: 'remanded', previousApprovedSeconds: 7_200 },
  { date: '2028-02-28', state: 'unknown', reason: 'recheck-required', previousApprovedSeconds: 3_600 },
  { date: '2028-02-29', state: 'confirmed-nonwork', seconds: 0 },
];
afterEach(cleanup);

it('compares admitted prior values in one list; unknown does not become zero', () => {
  const { container } = render(<OwnActualHistory days={days} selectedDate="2028-02-27" />);
  expect(container.querySelector('details')?.open).toBe(true);
  const text = container.textContent;
  expect(text).toContain('承認済みの比較 1日・承認待ち 1日・現行未確認 2日');
  const rows = within(container).getAllByRole('listitem');
  expect(rows).toHaveLength(4);
  expect(rows[0].textContent).toContain('過去の承認値2時間0分承認済み実働1時間0分承認済みの増減1時間0分減');
  expect(rows[1].textContent).toContain('提出値の増減（未承認）0時間0分1秒増');
  expect(rows[2].textContent).toContain('差戻し現在の実働は未確認実働の増減未確認');
  expect(rows[3].textContent).toContain('根拠の再確認現在の実働は未確認実働の増減未確認');
  const current = within(rows[2]).getByRole('link');
  expect(current.getAttribute('aria-current')).toBe('true');
  expect(current.getAttribute('href')).toBe('/app/attendance-v2/me/actuals?month=2028-02&date=2028-02-27#verified-actuals-selected-title');
  expect(container.querySelector('button,form,input')).toBeNull();
});

it('omits the list when there is no prior confirmed value and keeps it collapsed when no history day is selected', () => {
  const { container, rerender } = render(<OwnActualHistory days={days.slice(-1)} selectedDate={null} />);
  expect(container.querySelector('details')).toBeNull();
  rerender(<OwnActualHistory days={days} selectedDate={null} />);
  expect(container.querySelector('details')?.open).toBe(false);
});
