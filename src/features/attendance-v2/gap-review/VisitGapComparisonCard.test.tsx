// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { VisitGapComparisonCard } from './VisitGapComparisonCard';

afterEach(cleanup);

it('distinguishes unavailable from a verified empty read', () => {
  const { rerender } = render(<VisitGapComparisonCard view={{ status: 'unavailable' }} />);
  expect(screen.getByRole('status').textContent).toContain('比較できません');
  expect(screen.queryByText('確認対象の区間はありません')).toBeNull();
  rerender(<VisitGapComparisonCard view={{ status: 'available', items: [] }} />);
  expect(screen.getByRole('status').textContent).toContain('確認対象の区間はありません');
});

it('renders the anonymous JST review candidate without an action or finalized time', () => {
  render(<VisitGapComparisonCard view={{ status: 'available', items: [{
    key: 'gap-0', startSecond: Date.parse('2028-02-01T08:50:00+09:00') / 1000,
    endSecond: Date.parse('2028-02-01T09:10:00+09:00') / 1000,
    priority: 'routine', dueSecond: null, seen: false, resolved: false, proposal: 'travel-candidate',
  }] }} />);
  const item = screen.getByRole('listitem');
  expect(item.textContent).toContain('2028/02/01 08:50:00〜2028/02/01 09:10:00（日本時間）');
  expect([...item.querySelectorAll('time')].map(node => node.getAttribute('datetime'))).toStrictEqual([
    '2028-01-31T23:50:00.000Z', '2028-02-01T00:10:00.000Z',
  ]);
  expect(screen.getByText('移動の候補 ／ 要確認')).toBeTruthy();
  expect(screen.getByText(/給与計算には使いません/)).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(screen.queryByText('gap-0')).toBeNull();
});
