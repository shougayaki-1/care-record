import type { Meta, StoryObj } from '@storybook/nextjs-vite';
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

export const ConfirmedSelfAttendance: Story = {
  args: {
    page: {
      state: 'visible', month,
      view: {
        state: 'ready', period: month.period, snapshotAt: '2026-12-22T00:00:00Z',
        attendance: { state: 'current', revision: 'fixture-only', workedSeconds: 347_400, overtimeSeconds: 28_800 },
        upcoming: [
          { key: 'fixture-shift-1', startAt: '2026-12-23T00:00:00Z', endAt: '2026-12-23T03:00:00Z', state: 'scheduled' },
          { key: 'fixture-shift-2', startAt: '2026-12-24T04:00:00Z', endAt: '2026-12-24T07:00:00Z', state: 'changed' },
          { key: 'fixture-shift-3', startAt: '2026-12-25T02:00:00Z', endAt: '2026-12-25T04:00:00Z', state: 'cancelled' },
        ],
        applications: [
          { key: 'fixture-application-1', kind: 'correction', status: 'returned',
            submittedAt: '2026-12-18T01:00:00Z', responseDueAt: '2026-12-24T08:00:00Z' },
          { key: 'fixture-application-2', kind: 'leave', status: 'approved',
            submittedAt: '2026-12-17T04:00:00Z', attendanceEffect: { state: 'included', revision: 'fixture-only' } },
        ],
      },
    },
  },
};

export const ReadHeld: Story = {
  args: { page: { state: 'visible', month, view: { state: 'failed' } } },
};
