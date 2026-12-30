// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SelfAttendancePageView } from './SelfAttendancePageView';
import { resolveSelfAttendanceMonth } from './selfAttendanceMonth';
import type { SelfAttendancePageResult } from './readSelfAttendancePage';

const month = resolveSelfAttendanceMonth('2028-02', new Date())!;
const base = '/app/attendance-v2/me';
const workDate = '2028-02-29';
const page: Extract<SelfAttendancePageResult, { state: 'visible' }> = {
  state: 'visible', month, verifiedMonthEntry: true, sourceDay: { state: 'choose' },
  view: { state: 'ready', period: month.period, snapshotAt: '2028-02-28T00:00:00Z',
    attendance: { state: 'unavailable' }, applications: [], upcoming: [
      { key: 'synthetic-plan', startAt: '2028-02-28T15:00:00Z', endAt: '2028-02-29T01:00:00Z', state: 'scheduled' },
      { key: 'synthetic-overnight', startAt: '2028-02-29T14:30:00Z', endAt: '2028-02-29T16:00:00Z', state: 'changed' },
      { key: 'synthetic-cancelled', startAt: '2028-02-27T00:00:00Z', endAt: '2028-02-27T03:00:00Z', state: 'cancelled' },
      { key: 'synthetic-before-month', startAt: '2028-01-31T14:00:00Z', endAt: '2028-01-31T16:00:00Z', state: 'scheduled' },
    ] },
};
afterEach(cleanup);

describe('employee schedule and same-day application navigation', () => {
  it('links the explicitly displayed shift start date to the existing source-selection reader', () => {
    render(<SelfAttendancePageView page={page} />);
    const shifts = within(screen.getByRole('region', { name: '勤務予定・変更' }));
    const rows = shifts.getAllByRole('listitem');
    const href = (day: string) => `${base}?month=2028-02&sourceDate=${day}#my-attendance-source-title`;
    expect(within(rows[0]).getByRole('link').getAttribute('href')).toBe(href(workDate));
    expect(within(rows[1]).getByRole('link').getAttribute('href')).toBe(href(workDate));
    expect(within(rows[2]).getByRole('link').getAttribute('href')).toBe(href('2028-02-27'));
    expect(within(rows[3]).queryByRole('link')).toBeNull();
    expect(screen.queryByRole('link', { name: 'この日の勤務を手入力' })).toBeNull();
  });
  it('keeps the selected day through the existing first entry, readback and independent read routes', () => {
    const { rerender } = render(<SelfAttendancePageView page={{ ...page, sourceDay: { state: 'manual-ready', workDate } }} />);
    const manualPath = `${base}/manual/${workDate}`;
    expect(screen.getByRole('link', { name: 'この日の勤務を手入力' }).getAttribute('href')).toBe(manualPath);
    expect(screen.getByRole('link', { name: `${workDate} の実働を確認` }).getAttribute('href'))
      .toBe(`${base}/actuals?month=2028-02&date=${workDate}#verified-actuals-selected-title`);
    expect(screen.getByRole('link', { name: `${workDate} の現在の勤務予定を確認` }).getAttribute('href'))
      .toBe(`/app/attendance-v2/current-schedule?month=2028-02&date=${workDate}`);
    rerender(<SelfAttendancePageView page={{ ...page, sourceDay: { state: 'manual-submitted', workDate } }} />);
    expect(screen.getByRole('link', { name: 'この日の提出状況を確認' }).getAttribute('href')).toBe(manualPath);
    expect(within(screen.getByRole('region', { name: '勤務の出典' })).getByRole('status').textContent).toContain('実働の承認結果ではありません');
    expect(screen.queryByRole('link', { name: 'この日の勤務を手入力' })).toBeNull();
    rerender(<SelfAttendancePageView page={{ ...page, sourceDay: { state: 'unconfirmed-source', workDate } }} />);
    expect(screen.queryByRole('link', { name: 'この日の勤務を手入力' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'この日の提出状況を確認' })).toBeNull();
    expect(within(screen.getByRole('region', { name: '勤務の出典' })).getByRole('status').textContent).toContain('勤務の出典をまだ確認できません');
  });
  it.each([{ ...page, verifiedMonthEntry: undefined }, { ...page, sourceDay: undefined }])(
    'keeps the displayed schedule without adding day links absent the existing reader/entry evidence', candidate => {
      render(<SelfAttendancePageView page={candidate} />);
      const shifts = within(screen.getByRole('region', { name: '勤務予定・変更' }));
      expect(shifts.getAllByRole('listitem')).toHaveLength(4);
      expect(shifts.queryByRole('link')).toBeNull();
    });
});
