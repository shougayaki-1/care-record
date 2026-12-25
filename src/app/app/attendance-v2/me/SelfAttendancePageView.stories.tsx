import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, within } from 'storybook/test';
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
    await expect(screen.queryByRole('link', { name: /給与|他の職員|設定/ })).not.toBeInTheDocument();
    await expect(screen.queryByText('0時間0分')).not.toBeInTheDocument();
  },
};
