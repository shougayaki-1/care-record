// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { LaborPremiumType } from '@/utils/laborPremium';
import { OvertimeReferenceSummary, OvertimeReferenceValues } from './OvertimeReferenceValues';

const type: LaborPremiumType = {
  id: 'synthetic-overtime', name: '時間外', is_enabled: true, rate: 0.25, calc_method: 'additive',
  builtin_type: 'overtime', night_start_hour: null, night_end_hour: null,
  overtime_daily_threshold_hours: 7.5, overtime_weekly_threshold_hours: 37.5,
};
const values = { daily: { planned: 65, actual: 0 }, weekly: { planned: 140, actual: 125 } };
afterEach(cleanup);

describe('V1 read-only overtime reference display', () => {
  it('keeps planned and actual values independent and labels each staff reference as non-additive', () => {
    render(<OvertimeReferenceValues values={values} />);
    expect(screen.getByText('参考値（合算不可）')).toBeTruthy();
    expect(screen.getByText('日次のみ：予定1時間5分 ／ 実績0分')).toBeTruthy();
    expect(screen.getByText('週次のみ：予定2時間20分 ／ 実績2時間5分')).toBeTruthy();
  });

  it('shows the supplied V1 thresholds without treating these references as a V2 comparison or salary calculation', () => {
    render(<OvertimeReferenceSummary premiumTypes={[type]} totals={new Map([[type.id, values]])} />);
    const summary = within(screen.getByRole('region', { name: '時間外の参考集計' }));
    expect(summary.getByText('設定値：1日7.5時間 ／ 1週37.5時間')).toBeTruthy();
    expect(summary.getByText(/統計とCSVの時間外に同じ超過分が重複する場合があります。給与計算には使わないでください/)).toBeTruthy();
  });

  it('does not invent values or thresholds for an omitted reference type', () => {
    render(<OvertimeReferenceSummary premiumTypes={[type]} totals={new Map()} />);
    expect(screen.queryByText('設定値：1日7.5時間 ／ 1週37.5時間')).toBeNull();
    expect(screen.queryByText(/日次のみ：予定/)).toBeNull();
    expect(screen.queryByText(/0分/)).toBeNull();
  });
});
