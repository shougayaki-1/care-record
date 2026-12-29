// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { aggregateByTab, buildStatisticsCsv, type AggregatedData } from '@/utils/statisticsAggregation';
import { aggregateStatisticsForDisplay } from '@/utils/overtimeReferenceDisplay';
import type { LaborPremiumType } from '@/utils/laborPremium';
import { StaffReportView } from './StaffReportView';

const names = ['同名 A', '同名  A', '同名 A', '同名\u00a0A'];
const shift = (name: string, index: number) => ({
  id: `synthetic-shift-${index}`, start_at: '2026-12-14T00:00:00Z', end_at: '2026-12-14T06:00:00Z',
  status: 'published', client_id: `client-${index}`, clients: { name: `利用者 ${index}` },
  shift_segments: [],
  shift_staffs: [{ staff_id: `synthetic-staff-${index}`, staffs: { name } }],
});
const premium: LaborPremiumType = {
  id: 'overtime', name: '時間外', is_enabled: true, rate: 0.25, calc_method: 'additive',
  builtin_type: 'overtime', night_start_hour: null, night_end_hour: null,
  overtime_daily_threshold_hours: 8, overtime_weekly_threshold_hours: 40,
};
const input = (staffIdentityPreview: boolean, reference = false) => ({
  rawShifts: names.map(shift), rawReports: [], internalWorkRecords: [], targetMonth: '2026-12',
  premiumTypes: reference ? [premium] : [], staffIdentityPreview,
});

function View({ data, tabIndex = 0 }: { data: AggregatedData; tabIndex?: number }) {
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  return <StaffReportView tabIndex={tabIndex} premiumTypes={[]} visibleAggregatedData={data}
    expandedRows={expandedRows} setExpandedRows={setExpandedRows} getDetailRecordHref={() => null} getDetailShiftHref={() => null} />;
}

afterEach(cleanup);

describe('StaffReportView identity preview labels', () => {
  it.each([false, true])('labels visually colliding staff without changing source rows or details (reference=%s)', async (reference) => {
    const raw = aggregateByTab(input(true, reference)).byStaff;
    const { data, overtimeReference } = aggregateStatisticsForDisplay(input(true, reference)).byStaff;
    expect(Boolean(overtimeReference)).toBe(reference);
    expect(data.rows.map(row => ({ ...row, sameNameIndex: undefined })))
      .toEqual(raw.rows.map(row => ({ ...row, sameNameIndex: undefined })));
    expect(data.detailItemsPerStaff).toEqual(raw.detailItemsPerStaff);
    expect(data.premiumComparisonPerStaff).toEqual(raw.premiumComparisonPerStaff);
    expect(data.rows).toHaveLength(4);
    expect(data.rows.map(row => row.plannedHours)).toEqual([6, 6, 6, 6]);
    const before = structuredClone(data);
    for (const row of data.rows) Object.freeze(row);
    const { container } = render(<View data={data} />);
    const colliding = data.rows.filter(row => !row.name.includes('\u00a0'));
    for (const [index, row] of colliding.entries()) {
      // Use raw textContent so the literal name itself cannot be normalized by this change.
      const label = `${row.name}（同名 ${index + 1}）`;
      const nameNodes = screen.getAllByText((_text, node) => node?.tagName === 'P' && node.textContent === label);
      expect(nameNodes).toHaveLength(2); // Table and compact card render the same ordinal.
      const tableCell = nameNodes.find(node => node.closest('td'))!.closest('td')!;
      const button = within(tableCell).getByRole('button', { name: /^担当明細を開く：/ });
      expect(button.getAttribute('aria-label')).toBe(`担当明細を開く：${label}`);
      expect(button.getAttribute('aria-expanded')).toBe('false');
      const onlyDetail = data.detailItemsPerStaff[row.staffKey!][0].clientName;
      fireEvent.click(button);
      expect(button.getAttribute('aria-expanded')).toBe('true');
      expect(await screen.findAllByText(new RegExp(onlyDetail))).toHaveLength(2);
      fireEvent.click(within(tableCell).getByRole('button', { name: /^担当明細を閉じる：/ }));
    }
    expect(screen.getAllByText((_text, node) => node?.tagName === 'P' && node.textContent === '同名\u00a0A')).toHaveLength(2);
    expect(container.textContent).not.toMatch(/synthetic-staff/);
    expect(data).toEqual(before);
  });

  it('distinguishes canonically equivalent kana on both layouts without merging staff or rewriting source names', () => {
    const names = ['架空 ガ', '架空 カ\u3099', '架空 ｶﾞ'];
    const original = { ...input(true), rawShifts: names.map(shift) };
    const data = aggregateStatisticsForDisplay(original).byStaff.data;
    const { container } = render(<View data={data} />);
    expect(data.rows).toHaveLength(3);
    for (const [index, name] of names.entries()) {
      const row = data.rows.find(item => item.staffKey === `staff:synthetic-staff-${index}`)!;
      expect(row.name).toBe(name); // No normalization of source values or identity keys.
      expect(row.plannedHours).toBe(6);
      expect(data.detailItemsPerStaff[row.staffKey!].map(item => item.clientName)).toEqual([`利用者 ${index}`]);
      const label = index === 2 ? name : `${name}（同名 ${index + 1}）`;
      const matches = [...container.querySelectorAll('button[aria-label]')].filter(button =>
        button.getAttribute('aria-label') === `担当明細を開く：${label}`);
      expect(matches).toHaveLength(2); // Desktop and compact controls; halfwidth kana stays distinct.
      expect(matches.filter(button => button.closest('table'))).toHaveLength(1);
    }
  });

  it('does not append ordinals to legacy staff or client rows', () => {
    const raw = aggregateByTab(input(false));
    const rendered = aggregateStatisticsForDisplay(input(false));
    const data = { byStaff: rendered.byStaff.data, byClient: rendered.byClient.data };
    expect(data).toEqual(raw);
    expect(buildStatisticsCsv(data.byStaff.rows, data.byStaff.premiumComparisonPerStaff, [], 0))
      .toBe(buildStatisticsCsv(raw.byStaff.rows, raw.byStaff.premiumComparisonPerStaff, [], 0));
    const { rerender } = render(<View data={data.byStaff} />);
    expect(data.byStaff.rows).toHaveLength(3);
    expect(screen.queryAllByText(/（同名 \d+）/)).toHaveLength(0);
    rerender(<View data={data.byClient} tabIndex={1} />);
    expect(screen.getAllByText('利用者 0')).toHaveLength(2);
    expect(screen.queryAllByText(/（同名 \d+）/)).toHaveLength(0);
  });
});
