import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { SelfAttendancePageView } from './SelfAttendancePageView';

const meta = {
  id: 'attendance-v2-self-page',
  title: 'Attendance V2/マイ勤怠',
  component: SelfAttendancePageView,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof SelfAttendancePageView>;

export default meta;
type Story = StoryObj<typeof meta>;

const month = {
  month: '2026-12', label: '2026年12月',
  period: { startDate: '2026-12-01', endDate: '2026-12-31' },
  previousMonth: '2026-11', nextMonth: '2027-01',
} as const;

export const RequiredApprovalEvidenceUnverified: Story = {
  name: '承認完了の証跡が未確認（表示保留）',
  args: {
    page: {
      state: 'visible', month,
      view: {
        state: 'ready', period: month.period, snapshotAt: '2026-12-22T00:00:00Z',
        attendance: { state: 'unavailable' },
        requiredApprovalsUnverified: true,
        upcoming: [
          { key: 'fixture-shift-1', startAt: '2026-12-23T00:00:00Z', endAt: '2026-12-23T03:00:00Z', state: 'scheduled' },
          { key: 'fixture-shift-2', startAt: '2026-12-24T04:00:00Z', endAt: '2026-12-24T07:00:00Z', state: 'changed' },
          { key: 'fixture-shift-3', startAt: '2026-12-25T02:00:00Z', endAt: '2026-12-25T04:00:00Z', state: 'cancelled' },
        ],
        applications: [
          { key: 'a1', kind: 'correction', status: 'returned',
            submittedAt: '2026-12-18T01:00:00Z', responseDueAt: '2026-12-24T08:00:00Z' },
          { key: 'a2', kind: 'leave', status: 'approved',
            submittedAt: '2026-12-17T04:00:00Z', attendanceEffect: { state: 'included', revision: 'fixture-only' } },
        ],
      },
    },
  },
};

export const ReadHeld: Story = {
  args: { page: { state: 'visible', month, view: { state: 'failed' } } },
};

export const SelfSourceUnconfirmed: Story = {
  name: '勤務日の出典を確認できない',
  args: {
    page: {
      state: 'visible', month,
      sourceDay: { state: 'unconfirmed-source', workDate: '2026-12-22' },
      view: {
        state: 'ready', period: month.period, snapshotAt: '2026-12-22T00:00:00Z',
        attendance: { state: 'unavailable' }, upcoming: [], applications: [],
      },
    },
  },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    const day = screen.getByLabelText(/^勤務日（日本時間）/);
    await expect(day).toHaveValue('2026-12-22');
    await expect(day).toHaveAttribute('min', '2026-12-01');
    await expect(day).toHaveAttribute('max', '2026-12-31');
    await expect(screen.getByText(/勤務の出典をまだ確認できません。事業所の勤怠担当者へ/)).toBeVisible();
    await expect(screen.queryByText('0時間0分')).not.toBeInTheDocument();
  },
};

export const SelfSourceNotYetAttested: Story = {
  name: '必要な実働承認を確認できない',
  args: {
    page: {
      state: 'visible', month,
      verifiedMonthEntry: true,
      sourceDay: { state: 'unconfirmed-approvals', workDate: '2026-12-22' },
      view: {
        state: 'ready', period: month.period, snapshotAt: '2026-12-22T00:00:00Z',
        attendance: { state: 'unavailable' }, upcoming: [], applications: [],
      },
    },
  },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await expect(screen.getByText(/すべての勤務について必要な承認を確認できない/)).toBeVisible();
    await expect(screen.getByRole('link', { name: '2026-12-22 の実働を確認' }))
      .toHaveAttribute('href', '/app/attendance-v2/me/actuals?month=2026-12&date=2026-12-22#verified-actuals-selected-title');
    await expect(screen.queryByRole('link', { name: /給与|他の職員|設定/ })).not.toBeInTheDocument();
    await expect(screen.queryByText('0時間0分')).not.toBeInTheDocument();
  },
};


export const SameMonthVerifiedNavigation: Story = {
  name: '同じ月の本人確認入口',
  args: { page: { state: 'visible', month, verifiedMonthEntry: true,
    view: { state: 'ready', period: month.period, snapshotAt: '2026-12-22T00:00:00Z',
      attendance: { state: 'unavailable' }, upcoming: [], applications: [] } } },
  play: async ({ canvasElement }) => {
    const nav = within(within(canvasElement).getByRole('navigation', { name: 'この月の本人確認' }));
    await expect(nav.getByRole('link',{name:'確認済み実働を開く'})).toHaveAttribute('href','/app/attendance-v2/me/actuals?month=2026-12');
    await expect(nav.getByRole('link',{name:'確定済み勤務予定を開く'})).toHaveAttribute('href','/app/attendance-v2/me/confirmed-schedule?month=2026-12');
    await expect(nav.getByRole('link',{name:'個人の休日暦を開く'})).toHaveAttribute('href','/app/attendance-v2/me/holiday-calendar?month=2026-12');
    await expect(nav.getByRole('link',{name:'月締めの状態を開く'})).toHaveAttribute('href','/app/attendance-v2/me/month-closure?month=2026-12');
  },
};

export const SnapshotHeldWithVerifiedNavigation: Story = {
  name: '月次スナップショット保留・本人確認入口あり',
  args: { page: { state: 'visible', month, view: { state: 'failed' }, verifiedMonthEntry: true } },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await expect(screen.getByRole('navigation',{name:'この月の本人確認'})).toBeVisible();
    const refresh = screen.getByRole('button',{name:'この月を再読み込み'});
    await expect(refresh).toBeVisible();
    await expect(refresh).toHaveAttribute('type', 'submit');
    const form = refresh.closest('form');
    await expect(form).toHaveAttribute('method', 'get');
    await expect(form).toHaveAttribute('action', '/app/attendance-v2/me');
    await expect(form?.querySelector('input[name="month"]')).toHaveValue(month.month);
    await expect(screen.queryByRole('link',{name:'この月を再読み込み'})).not.toBeInTheDocument();
    await expect(screen.queryByText('0時間0分')).not.toBeInTheDocument();
  },
};

export const ReturnedApplications: Story = {
  name: '申請の種類をまたいで差戻しを期限順に確認',
  args: { page: { state: 'visible', month, view: {
    state: 'ready', period: month.period, snapshotAt: '2026-12-22T00:00:00Z',
    attendance: { state: 'unavailable' }, upcoming: [],
    applications: [
      { key: 'leave', kind: 'leave', status: 'returned', submittedAt: '2026-12-18T01:00:00Z', responseDueAt: null },
      { key: 'correction', kind: 'correction', status: 'returned', submittedAt: '2026-12-19T01:00:00Z', responseDueAt: '2026-12-24T08:00:00Z' },
      { key: 'expense', kind: 'expense', status: 'returned', submittedAt: '2026-12-20T01:00:00Z', responseDueAt: '2026-12-23T08:00:00Z' },
    ],
  } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/最も早い対応期限/)).toHaveTextContent('2026/12/23 17:00');
    await expect(canvas.getByText('期限未設定の差戻しが1件あります。')).toBeVisible();
    canvas.getByRole('button', { name: '差戻し3件の申請状況を確認' }).focus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(canvas.getByRole('heading', { name: '申請状況・対応期限' })).toHaveFocus());
    await expect(canvas.getByRole('button', { name: 'すべての差戻し（3件）' })).toHaveAttribute('aria-pressed', 'true');
    const rows = canvas.getAllByText(/差戻し・要対応/);
    await expect(rows[0]).toHaveTextContent('経費');
    await expect(rows[1]).toHaveTextContent('勤怠訂正');
    await expect(rows[2]).toHaveTextContent('休暇');
    await userEvent.click(canvas.getByRole('button', { name: '差戻しの休暇（1件）' }));
    await expect(canvas.getByText(/差戻し・要対応/)).toHaveTextContent('休暇');
  },
};

export const ScheduleToDaySource: Story = {
  name: '勤務予定の開始日から申告と承認結果確認へ',
  args: { page: { state: 'visible', month, verifiedMonthEntry: true,
    sourceDay: { state: 'manual-ready', workDate: '2026-12-24' }, view: {
      state: 'ready', period: month.period, snapshotAt: '2026-12-22T00:00:00Z',
      attendance: { state: 'unavailable' }, applications: [], upcoming: [
        { key: 'example-shift', startAt: '2026-12-23T15:00:00Z', endAt: '2026-12-24T01:00:00Z', state: 'scheduled' },
      ],
    } } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('link', { name: '2026-12-24（予定の開始日）の勤務の出典を確認' })).toHaveAttribute('href',
      '/app/attendance-v2/me?month=2026-12&sourceDate=2026-12-24#my-attendance-source-title');
    await expect(canvas.getByRole('link', { name: 'この日の勤務を手入力' })).toHaveAttribute('href', '/app/attendance-v2/me/manual/2026-12-24');
    await expect(canvas.getByRole('link', { name: '2026-12-24 の実働を確認' })).toHaveAttribute('href',
      '/app/attendance-v2/me/actuals?month=2026-12&date=2026-12-24#verified-actuals-selected-title');
    await expect(canvas.getByRole('link', { name: '2026-12-24 の現在の勤務予定を確認' })).toHaveAttribute('href',
      '/app/attendance-v2/current-schedule?month=2026-12&date=2026-12-24');
  },
};
