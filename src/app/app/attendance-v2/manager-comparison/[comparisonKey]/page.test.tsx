// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ManagerComparisonPageView } from '@/features/attendance-v2/comparison-service/readManagerComparisonPage';
import ManagerComparisonPage from './page';

const doubles = vi.hoisted(() => ({
  runtime: vi.fn(), read: vi.fn(), notFound: vi.fn(() => { throw new Error('not-found'); }),
}));
vi.mock('next/navigation', () => ({ notFound: doubles.notFound }));
vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: doubles.runtime }));
vi.mock('@/features/attendance-v2/comparison-service/readManagerComparisonPage', () => ({ readManagerComparisonPage: doubles.read }));

const comparisonKey = 'synthetic-opaque-case-r1';
const route = () => ManagerComparisonPage({ params: Promise.resolve({ comparisonKey }) });
beforeEach(() => {
  vi.clearAllMocks();
  doubles.runtime.mockReturnValue(true);
  doubles.read.mockResolvedValue({ status: 'unavailable' });
});
afterEach(cleanup);

it('does not run compare while OFF and cannot reveal detail without an installed provider', async () => {
  doubles.runtime.mockReturnValueOnce(false);
  await expect(route()).rejects.toThrow('not-found');
  expect(doubles.read).not.toHaveBeenCalled();
  await expect(route()).rejects.toThrow('not-found');
  expect(doubles.read).toHaveBeenCalledExactlyOnceWith(comparisonKey);
});

const startSecond = Date.parse('2028-01-03T18:00:00+09:00') / 1000;
const endSecond = startSecond + 3600;
const lane = { seconds: 3600, intervals: [{ startSecond, endSecond }] };
const comparison = {
  status: 'anonymous-comparison',
  intervals: [{ key: 'fixture-1', kind: 'confirmed-work', startSecond: startSecond - 3600, endSecond }],
  referenceComparison: { startedWeek: lane, calendarWeek: lane, v1: { status: 'not-observed' } },
} satisfies ManagerComparisonPageView;

it('keeps a held view free of numeric results and treats a missing V1 observation as unknown, not zero', async () => {
  doubles.read.mockResolvedValueOnce({ status: 'held', reason: 'versions' });
  const { rerender } = render(await route());
  expect(screen.getByRole('status').textContent).toContain('現在版が一致した状態で取得できません');
  expect(screen.queryByRole('heading', { name: '従来集計と時間外候補の照合' })).toBeNull();
  doubles.read.mockResolvedValueOnce(comparison);
  rerender(await route());
  expect(screen.getByText('正規化実働の確認済み区間')).toBeTruthy();
  expect(screen.getByText(/事業所別の業務時間や配賦、過去の暦・規則版は確認できません/)).toBeTruthy();
  expect(screen.getByText('従来集計の観測値は未取得です。0分や一致とはみなしません。')).toBeTruthy();
  expect(screen.queryByText(/従来集計の観測値（参考）/)).toBeNull();
  expect(screen.queryByText(comparisonKey)).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

it('shows equal totals without passing them as a match when the JST intervals differ', async () => {
  doubles.read.mockResolvedValueOnce({
    ...comparison,
    referenceComparison: {
      ...comparison.referenceComparison,
      v1: {
        status: 'reference-only', observation: { seconds: 3600, intervals: [{
          startSecond: startSecond - 3600, endSecond: startSecond,
        }] },
        relation: { startedWeek: 'different', calendarWeek: 'different' },
      },
    },
  } satisfies ManagerComparisonPageView);
  render(await route());
  expect(screen.getByText('従来集計の観測値（参考）：1時間')).toBeTruthy();
  expect(screen.getByText('候補A：始業週：1時間（従来集計と対象区間に差あり）')).toBeTruthy();
  expect(screen.getByText('候補B：暦週分割：1時間（従来集計と対象区間に差あり）')).toBeTruthy();
  expect(screen.getByText(/この照合だけでは差の原因を確定できません/)).toBeTruthy();
  const details = screen.getByText('対象区間を確認（日本時間）').closest('details');
  expect(details).not.toBeNull();
  expect(details!.open).toBe(false);
  details!.open = true;
  expect(within(screen.getByRole('region', { name: '従来集計の観測区間（参考）' })).getByRole('listitem').textContent)
    .toContain('17:00:00〜2028/01/03 18:00:00');
  expect(within(screen.getByRole('region', { name: '候補A：始業週' })).getByRole('listitem').textContent)
    .toContain('18:00:00〜2028/01/03 19:00:00');
});
