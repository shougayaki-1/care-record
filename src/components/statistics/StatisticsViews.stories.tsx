import { useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import createCache, { type EmotionCache } from '@emotion/cache';
import { CacheProvider } from '@emotion/react';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { CssBaseline, ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import type { AggregatedData, ShiftVarianceRow } from '@/utils/statisticsAggregation';
import type { LaborPremiumType } from '@/utils/laborPremium';
import { aggregateStatisticsForDisplay } from '@/utils/overtimeReferenceDisplay';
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
    await userEvent.click(canvas.getByRole('button', { name: '予実詳細を開く：職員A' }));
    await expect(canvas.getByRole('link', { name: '実績確認：職員A、利用者A、10/22 10:00 - 10/22 11:00' })).toHaveAttribute('href', '/app/record/client-a?reportId=report-a');
    const labels = canvas.getAllByText('利用者A 10/22 10:00 - 10/22 11:00');
    await expect(labels).toHaveLength(1);
    await expect(labels.find(node => node.checkVisibility())).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: '予実詳細を閉じる：職員A' }));
  },
};
const overtimeType: LaborPremiumType = {
  id: 'overtime', name: '時間外', is_enabled: true, rate: 0.25, calc_method: 'additive',
  builtin_type: 'overtime', night_start_hour: null, night_end_hour: null,
  overtime_daily_threshold_hours: 8, overtime_weekly_threshold_hours: 40,
};
const overtimeArgs = {
  premiumTypes: [overtimeType],
  visibleAggregatedData: {
    ...data,
    premiumComparisonPerStaff: { '職員A': { overtime: { planned: 540, actual: 360, diff: -180 } } },
  },
};
const referenceTexts = ['日次のみ：予定2時間 ／ 実績1時間', '週次のみ：予定3時間 ／ 実績2時間'];

function OvertimeReferenceExample(args: ComponentProps<typeof StaffReportView>) {
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  const values = { daily: { planned: 120, actual: 60 }, weekly: { planned: 180, actual: 120 } };
  const overtimeReference = {
    byStaff: new Map([['職員A', new Map([['overtime', values]])]]),
    totals: new Map([['overtime', values]]),
  };
  return (
    <>
      <OvertimeReferenceSummary premiumTypes={args.premiumTypes} totals={overtimeReference.totals} />
      <StaffReportView {...args} overtimeReference={overtimeReference} expandedRows={expandedRows} setExpandedRows={setExpandedRows} />
    </>
  );
}

export const SeparateOvertimeReferences: Story = {
  args: overtimeArgs,
  render: args => <OvertimeReferenceExample {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole('region', { name: /^予実の内訳：/ })).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: '予実詳細を開く：職員A' }));
    for (const reference of referenceTexts) await expect(canvas.getAllByText(reference)).toHaveLength(2);
    await expect(within(canvas.getByRole('region', { name: '時間外の参考集計' })).getByText(/足し合わせないでください/)).toBeVisible();
    await expect(canvas.getAllByText('時間外（従来集計）', { exact: true })).toHaveLength(1);
    await expect(canvas.getAllByText('参考値（合算不可）')).toHaveLength(2);
    await expect(canvas.getByText('設定値：1日8時間 ／ 1週40時間')).toBeVisible();
    await expect(within(canvas.getByRole('region', { name: '時間外の参考集計' })).getByText(/給与計算には使わないでください/)).toBeVisible();
    for (const value of ['予定 9.0h', '実績 6.0h', '差異 -3.0h']) {
      await expect(canvas.getAllByText(value)).toHaveLength(1);
    }
  },
};

// An isolated iframe applies real media queries without resizing the whole test runner.
function OvertimeReferenceFrame({ width, args }: { width: number; args: ComponentProps<typeof StaffReportView> }) {
  const [target, setTarget] = useState<{ document: Document; cache: EmotionCache } | null>(null);
  return (
    <>
      <iframe title={`時間外の参考集計 ${width}px`} srcDoc="<!doctype html><html lang='ja'><body></body></html>"
        style={{ display: 'block', width, height: 620, border: 0 }}
        onLoad={event => {
          const document = event.currentTarget.contentDocument;
          if (document) setTarget({ document, cache: createCache({ key: 'overtime-reference-frame', container: document.head }) });
        }} />
      {target && createPortal(
        <CacheProvider value={target.cache}><ThemeProvider theme={theme}>
          <CssBaseline /><OvertimeReferenceExample {...args} />
        </ThemeProvider></CacheProvider>, target.document.body,
      )}
    </>
  );
}

const referenceScreenWidths = [390, 768, 1280] as const;
export const ResponsiveOvertimeReferences: Story = {
  args: overtimeArgs,
  render: args => <>{referenceScreenWidths.map(width => <OvertimeReferenceFrame key={width} width={width} args={args} />)}</>,
  play: async ({ canvasElement }) => {
    for (const width of referenceScreenWidths) {
      const frame = within(canvasElement).getByTitle(`時間外の参考集計 ${width}px`) as HTMLIFrameElement;
      const getFrameCanvas = () => within(frame.contentDocument!.body);
      await waitFor(() => expect(getFrameCanvas().getByRole('region', { name: '時間外の参考集計' })).toBeVisible());
      await expect(frame.contentWindow?.innerWidth).toBe(width);
      const frameCanvas = getFrameCanvas();
      const summary = frameCanvas.getByRole('region', { name: '時間外の参考集計' });
      const table = frameCanvas.getByRole('table');
      await expect(frameCanvas.queryByRole('region', { name: /^予実の内訳：/ })).not.toBeInTheDocument();
      await userEvent.click(frameCanvas.getByRole('button', { name: '予実詳細を開く：職員A' }));
      await expect(frame.contentDocument!.documentElement.scrollWidth).toBeLessThanOrEqual(width);
      await expect(within(summary).getByText(/足し合わせないでください/)).toBeVisible();
      for (const value of ['予定 9.0h', '実績 6.0h', '差異 -3.0h']) {
        const displayed = frameCanvas.getAllByText(value).filter(node => node.checkVisibility());
        await expect(displayed).toHaveLength(1);
        await expect(displayed[0]).toBeVisible();
        if (width === 390) {
          await expect(displayed[0].getBoundingClientRect().right).toBeLessThanOrEqual(width);
        }
      }
      for (const text of referenceTexts) {
        const overview = within(summary).getByText(text);
        const item = within(table).getByText(text);
        await expect(frameCanvas.getAllByText(text)).toHaveLength(2);
        await expect(overview).toBeVisible();
        await expect(item).toBeVisible();
        if (width === 390) await expect(item.getBoundingClientRect().right).toBeLessThanOrEqual(width);
      }
    }
  },
};

export const EmptyDetails: Story = {
  args: { tabIndex: 1, visibleAggregatedData: { rows: [], premiumComparisonPerStaff: {}, detailItemsPerStaff: {} } },
  play: async ({ canvasElement }) => { await expect(within(canvasElement).getAllByText('データがありません').length).toBeGreaterThan(0); },
};
const variance: ShiftVarianceRow = {
  id: 'shift-a', shiftId: 'shift-a', clientId: 'client-a', clientName: '利用者A', staffNames: '職員A',
  startAt: '2026-12-31T14:30:00Z', endAt: '2026-12-31T16:30:00Z', plannedH: 2, actualH: null, diffH: null,
  reportId: null, segmentId: null, actualStaffNames: '', hasStaffMismatch: false,
  actualServiceTypeName: null, hasServiceTypeMismatch: false, isUnplanned: false, isLegacyReport: false, isMonthClipped: false,
};
export const MissingReport: Story = {
  render: () => <ShiftVarianceView shiftVarianceRows={[variance]} shiftVarianceTotals={{ plannedH: 2, actualH: 0 }} getRecordHref={() => '/app/record/client-a?shiftId=shift-a'} getShiftHref={() => '/app/shifts/manage?shiftId=shift-a'} onNavigate={fn()} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('link', { name: '実績作成' })).toHaveAttribute('href', '/app/record/client-a?shiftId=shift-a');
    await expect(canvas.getByRole('link', { name: 'シフト確認' })).toHaveAttribute('href', '/app/shifts/manage?shiftId=shift-a');
    const labels = canvas.getAllByText('12/31 23:30 - 1/1 01:30');
    await expect(labels).toHaveLength(1); // The responsive row renders this clock once.
    await expect(labels.find(node => node.checkVisibility())).toBeVisible();
  },
};
export const EmptyVariance: Story = {
  render: () => <ShiftVarianceView shiftVarianceRows={[]} shiftVarianceTotals={{ plannedH: 0, actualH: 0 }} getRecordHref={() => null} getShiftHref={() => null} onNavigate={fn()} />,
};

function StaffIdentityPreviewFrame({ width, args }: { width: number; args: ComponentProps<typeof StaffReportView> }) {
  const [target, setTarget] = useState<{ document: Document; cache: EmotionCache } | null>(null);
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  return (
    <>
      <iframe title={`職員ID別の試算 ${width}px`} srcDoc="<!doctype html><html lang='ja'><body></body></html>"
        style={{ display: 'block', width, height: 420, border: 0 }}
        onLoad={event => {
          const document = event.currentTarget.contentDocument;
          if (document) setTarget({ document, cache: createCache({ key: 'staff-id-preview-frame', container: document.head }) });
        }} />
      {target && createPortal(
        <CacheProvider value={target.cache}><ThemeProvider theme={theme}>
          <CssBaseline /><StaffReportView {...args} expandedRows={expandedRows} setExpandedRows={setExpandedRows} />
        </ThemeProvider></CacheProvider>, target.document.body,
      )}
    </>
  );
}

export const StaffIdentityPreview: Story = {
  args: {
    visibleAggregatedData: {
      rows: [1, 2].map(index => ({
        ...data.rows[0], name: '同名', staffKey: `staff:fixture-${index}`, staffIdentity: 'resolved',
        sameNameIndex: index, plannedHours: 1, actualHours: 1,
      })),
      detailItemsPerStaff: Object.fromEntries([1, 2].map(index => [
        `staff:fixture-${index}`, [{ ...data.detailItemsPerStaff.職員A[0], clientName: `利用者 ${index}` }],
      ])),
      premiumComparisonPerStaff: {},
    },
  },
  render: args => <>{referenceScreenWidths.map(width => <StaffIdentityPreviewFrame key={width} width={width} args={args} />)}</>,
  play: async ({ canvasElement }) => {
    for (const width of referenceScreenWidths) {
      const frame = within(canvasElement).getByTitle(`職員ID別の試算 ${width}px`) as HTMLIFrameElement;
      const frameCanvas = () => within(frame.contentDocument!.body);
      await waitFor(() => expect(frameCanvas().getAllByRole('button', { name: /^予実詳細を開く：/ })).toHaveLength(2));
      const canvas = frameCanvas();
      if (width >= 768) {
        const region = canvas.getByRole('region', { name: 'スタッフ別明細' });
        await expect(region.tabIndex).toBe(0);
        region.focus();
        await expect(region).toHaveFocus();
      }
      for (const index of [1, 2]) {
        await expect(canvas.getAllByText(`同名（同名 ${index}）`).filter(node => node.checkVisibility())).toHaveLength(1);
      }
      await expect(canvas.queryByRole('region', { name: /^予実の内訳：/ })).not.toBeInTheDocument();
      const compare = canvas.getByRole('button', { name: '予実詳細を開く：同名（同名 2）' });
      await userEvent.click(compare);
      const comparison = canvas.getByRole('region', { name: '予実の内訳：同名（同名 2）' });
      await expect(comparison).toHaveTextContent('利用者 2');
      await userEvent.click(within(comparison).getByRole('button', { name: '詳細を閉じる' }));
      await expect(compare).toHaveFocus();
      await userEvent.click(canvas.getByRole('button', { name: '予実詳細を開く：同名（同名 1）' }));
      await expect(canvas.getAllByText(/利用者 1/).filter(node => node.checkVisibility())).toHaveLength(1);
      await expect(canvas.queryByText(/利用者 2/)).not.toBeInTheDocument();
      await userEvent.click(canvas.getByRole('button', { name: '予実詳細を開く：同名（同名 2）' }));
      await expect(canvas.getAllByText(/利用者 2/).filter(node => node.checkVisibility())).toHaveLength(1);
    }
  },
};

export const StaffIdentityPreviewCollapsedNames: Story = {
  args: {
    visibleAggregatedData: aggregateStatisticsForDisplay({
      rawShifts: ['同名 A', '同名  A'].map((name, index) => ({
        id: `synthetic-shift-${index}`, start_at: '2026-12-14T00:00:00Z', end_at: '2026-12-14T06:00:00Z',
        status: 'published', client_id: `synthetic-client-${index}`, clients: { name: `利用者 ${index}` },
        shift_staffs: [{ staff_id: `synthetic-staff-${index}`, staffs: { name } }],
      })),
      rawReports: [], internalWorkRecords: [], targetMonth: '2026-12', premiumTypes: [], staffIdentityPreview: true,
    }).byStaff.data,
  },
  render: args => <>{referenceScreenWidths.map(width => <StaffIdentityPreviewFrame key={width} width={width} args={args} />)}</>,
  play: async ({ canvasElement }) => {
    for (const width of referenceScreenWidths) {
      const frame = within(canvasElement).getByTitle(`職員ID別の試算 ${width}px`) as HTMLIFrameElement;
      for (const ordinal of [1, 2]) {
        await waitFor(() => {
          const matches = within(frame.contentDocument!.body).getAllByText(`同名 A（同名 ${ordinal}）`);
          expect(matches.filter(node => node.checkVisibility())).toHaveLength(1);
        });
      }
    }
  },
};

export const IdenticalDetailsInOneRow: Story = {
  args: {
    visibleAggregatedData: {
      ...data,
      detailItemsPerStaff: { '職員A': [1, 2].map(index => ({
        ...data.detailItemsPerStaff.職員A[0], id: `synthetic-detail-${index}`, reportId: `synthetic-report-${index}`,
      })) },
    },
  },
  render: args => <>{[390, 768].map(width => <StaffIdentityPreviewFrame key={width} width={width}
    args={{ ...args, getDetailRecordHref: item => `/app/record/client-a?reportId=${item.reportId}` }} />)}</>,
  play: async ({ canvasElement }) => {
    for (const width of [390, 768]) {
      const frame = within(canvasElement).getByTitle(`職員ID別の試算 ${width}px`) as HTMLIFrameElement;
      const frameCanvas = () => within(frame.contentDocument!.body);
      await waitFor(() => expect(frameCanvas().getByRole('button', { name: '予実詳細を開く：職員A' })).toBeVisible());
      await userEvent.click(frameCanvas().getByRole('button', { name: '予実詳細を開く：職員A' }));
      for (const index of [1, 2]) {
        const label = `実績確認：職員A、利用者A、10/22 10:00 - 10/22 11:00（明細 ${index}）`;
        const link = frameCanvas().getByRole('link', { name: label });
        await expect(link).toHaveAttribute('href', `/app/record/client-a?reportId=synthetic-report-${index}`);
        await expect(link.getAttribute('aria-label')).not.toMatch(/synthetic-/);
      }
    }
  },
};

export const OutstandingRecordsWithoutHoursDifference: Story = {
  args: {
    visibleAggregatedData: {
      ...data,
      rows: [{ ...data.rows[0], actualHours: 2, serviceHours: 2, statusCounts: { pending: 1, remanded: 1 } }],
      detailItemsPerStaff: { '職員A': ['pending', 'remanded'].map(status => ({
        ...data.detailItemsPerStaff.職員A[0], id: status, status, reportId: `report-${status}`,
      })) },
    },
  },
  render: args => <>{[390, 768].map(width => <StaffIdentityPreviewFrame key={width} width={width}
    args={{ ...args, getDetailRecordHref: item => `/app/record/client-a?reportId=${item.reportId}` }} />)}</>,
  play: async ({ canvasElement }) => {
    for (const width of [390, 768]) {
      const frame = within(canvasElement).getByTitle(`職員ID別の試算 ${width}px`) as HTMLIFrameElement;
      const view = () => within(frame.contentDocument!.body);
      const button = await waitFor(() => view().getByRole('button', { name: '予実詳細を開く：職員A' }));
      await expect(button).toBeEnabled();
      await userEvent.click(button);
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      for (const [index, label, status] of [[1, '承認待ち', 'pending'], [2, '差戻し', 'remanded']] as const) {
        const link = view().getByRole('link', { name: new RegExp(`実績確認：職員A.*明細 ${index}）`) });
        await expect(link).toHaveAccessibleDescription(label);
        await expect(link).toHaveAttribute('href', `/app/record/client-a?reportId=report-${status}`);
      }
    }
  },
};
