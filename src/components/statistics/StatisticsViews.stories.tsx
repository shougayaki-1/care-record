import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import type { AggregatedData, ShiftVarianceRow } from '@/utils/statisticsAggregation';
import type { LaborPremiumType } from '@/utils/laborPremium';
import { StaffReportView } from './StaffReportView';
import { OvertimeReferenceSummary } from './OvertimeReferenceValues';
import { ShiftVarianceView } from './ShiftVarianceView';

const data: AggregatedData = {
  rows: [{ name: '職員A', plannedHours: 2, actualHours: 1, serviceHours: 1, travelHours: 0, internalHours: 0, statusCounts: { pending: 1, remanded: 0 } }],
  premiumComparisonPerStaff: {},
  detailItemsPerStaff: { '職員A': [{ id: 'report-a', kind: 'actual', clientName: '利用者A', reportId: 'report-a', clientId: 'client-a', startAt: '2026-10-22T01:00:00Z', endAt: '2026-10-22T02:00:00Z', hours: 1, status: 'pending' }] },
};
const meta = {
  title: 'Statistics/Views', component: StaffReportView,
  parameters: { layout: 'padded' },
  args: { tabIndex: 0, premiumTypes: [], visibleAggregatedData: data, expandedRows: {}, setExpandedRows: fn(), getDetailRecordHref: () => '/app/record/client-a?reportId=report-a', getDetailShiftHref: () => null },
} satisfies Meta<typeof StaffReportView>;
export default meta;
type Story = StoryObj<typeof meta>;

export const StaffDetails: Story = {
  render: function Render(args) {
    const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
    return <StaffReportView {...args} expandedRows={expandedRows} setExpandedRows={setExpandedRows} />;
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: '差異詳細を開く' }));
    await expect(canvas.getByRole('link', { name: '実績確認' })).toHaveAttribute('href', '/app/record/client-a?reportId=report-a');
    await userEvent.click(canvas.getByRole('button', { name: '差異詳細を閉じる' }));
  },
};
const overtimeType: LaborPremiumType = {
  id: 'overtime', name: '時間外', is_enabled: true, rate: 0.25, calc_method: 'additive',
  builtin_type: 'overtime', night_start_hour: null, night_end_hour: null,
  overtime_daily_threshold_hours: 8, overtime_weekly_threshold_hours: 40,
};

export const SeparateOvertimeReferences: Story = {
  args: {
    premiumTypes: [overtimeType],
    visibleAggregatedData: {
      ...data,
      premiumComparisonPerStaff: { '職員A': { overtime: { planned: 540, actual: 360, diff: -180 } } },
    },
  },
  render: (args) => {
    const values = { daily: { planned: 120, actual: 60 }, weekly: { planned: 180, actual: 120 } };
    const overtimeReference = {
      byStaff: new Map([['職員A', new Map([['overtime', values]])]]),
      totals: new Map([['overtime', values]]),
    };
    return (
      <>
        <OvertimeReferenceSummary premiumTypes={args.premiumTypes} totals={overtimeReference.totals} />
        <StaffReportView {...args} overtimeReference={overtimeReference} />
      </>
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Overview, responsive staff card and desktop cell show the independent figures.
    await expect(canvas.getAllByText('日次のみ：予定2時間 ／ 実績1時間')).toHaveLength(3);
    await expect(canvas.getAllByText('週次のみ：予定3時間 ／ 実績2時間')).toHaveLength(3);
    await expect(within(canvas.getByRole('region', { name: '時間外の参考集計' })).getByText(/足し合わせないでください/)).toBeVisible();
    await expect(canvas.getAllByText(/従来集計/)).toHaveLength(2);
    await expect(canvas.getAllByText(/9.0 \/ 6.0 \/ -3.0/)).toHaveLength(2);
  },
};

export const EmptyDetails: Story = {
  args: { tabIndex: 1, visibleAggregatedData: { rows: [], premiumComparisonPerStaff: {}, detailItemsPerStaff: {} } },
  play: async ({ canvasElement }) => { await expect(within(canvasElement).getAllByText('データがありません').length).toBeGreaterThan(0); },
};
const variance: ShiftVarianceRow = {
  id: 'shift-a', shiftId: 'shift-a', clientId: 'client-a', clientName: '利用者A', staffNames: '職員A',
  startAt: '2026-10-22T01:00:00Z', endAt: '2026-10-22T03:00:00Z', plannedH: 2, actualH: null, diffH: null,
  reportId: null, segmentId: null, actualStaffNames: '', hasStaffMismatch: false,
  actualServiceTypeName: null, hasServiceTypeMismatch: false, isUnplanned: false, isLegacyReport: false, isMonthClipped: false,
};
export const MissingReport: Story = {
  render: () => <ShiftVarianceView shiftVarianceRows={[variance]} shiftVarianceTotals={{ plannedH: 2, actualH: 0 }} getRecordHref={() => '/app/record/client-a?shiftId=shift-a'} getShiftHref={() => '/app/shifts/manage?shiftId=shift-a'} onNavigate={fn()} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('link', { name: '実績作成' })).toHaveAttribute('href', '/app/record/client-a?shiftId=shift-a');
    await expect(canvas.getByRole('link', { name: 'シフト確認' })).toHaveAttribute('href', '/app/shifts/manage?shiftId=shift-a');
  },
};
export const EmptyVariance: Story = {
  render: () => <ShiftVarianceView shiftVarianceRows={[]} shiftVarianceTotals={{ plannedH: 0, actualH: 0 }} getRecordHref={() => null} getShiftHref={() => null} onNavigate={fn()} />,
};
