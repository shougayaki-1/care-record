// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { LaborPremiumType } from '@/utils/laborPremium';
import { getStatisticsRowKey, type AggregatedData } from '@/utils/statisticsAggregation';
import { StaffReportView } from './StaffReportView';

vi.mock('@/utils/statisticsAggregation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/statisticsAggregation')>();
  return { ...actual, getStatisticsRowKey: vi.fn(actual.getStatisticsRowKey) };
});

afterEach(cleanup);

it('evaluates each row once and gives both responsive layouts the same expansion state', () => {
  const baseline = { name: '合成職員', plannedHours: 2, actualHours: 2, serviceHours: 2, travelHours: 0, internalHours: 0, statusCounts: { pending: 0, remanded: 0 } };
  const data: AggregatedData = {
    rows: [
      { ...baseline, staffKey: 'staff:one', staffIdentity: 'resolved', sameNameIndex: 1 },
      { ...baseline, staffKey: 'staff:two', staffIdentity: 'resolved', sameNameIndex: 2 },
    ],
    premiumComparisonPerStaff: { 'staff:one': { overtime: { planned: 11, actual: 10, diff: -1 } } },
    detailItemsPerStaff: {},
  };
  const overtime: LaborPremiumType = {
    id: 'overtime', name: '時間外', is_enabled: true, rate: 0.25, calc_method: 'additive',
    builtin_type: 'overtime', night_start_hour: null, night_end_hour: null,
    overtime_daily_threshold_hours: 8, overtime_weekly_threshold_hours: null,
  };
  vi.mocked(getStatisticsRowKey).mockClear();
  render(<StaffReportView
    tabIndex={0}
    premiumTypes={[overtime]}
    visibleAggregatedData={data}
    expandedRows={{ 'staff:one': true }}
    setExpandedRows={vi.fn()}
    getDetailRecordHref={() => null}
    getDetailShiftHref={() => null}
  />);

  expect(screen.getAllByText('合成職員（同名 1）')).toHaveLength(2);
  expect(screen.getAllByText('合成職員（同名 2）')).toHaveLength(2);
  expect(screen.getAllByLabelText('担当明細を閉じる：合成職員（同名 1）').map(button => (button as HTMLButtonElement).disabled))
    .toEqual([false, false]);
  expect(screen.getAllByLabelText('担当明細を開く：合成職員（同名 2）').map(button => (button as HTMLButtonElement).disabled))
    .toEqual([true, true]);
  expect(screen.getByRole('region', { name: 'スタッフ別明細' }).tabIndex).toBe(0);
  expect(screen.getAllByLabelText('担当明細を閉じる：合成職員（同名 1）').every(button => button.getAttribute('aria-expanded') === 'true')).toBe(true);
  expect(screen.getAllByLabelText('担当明細を開く：合成職員（同名 2）').every(button => button.getAttribute('aria-expanded') === 'false')).toBe(true);
  expect(getStatisticsRowKey).toHaveBeenCalledTimes(data.rows.length);
});
