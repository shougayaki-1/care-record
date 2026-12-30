import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, within } from 'storybook/test';
import { OwnCurrentScheduleCard } from './OwnCurrentScheduleCard';

const meta = {
  title: 'Attendance/OwnCurrentSchedule',
  component: OwnCurrentScheduleCard,
  parameters: { layout: 'padded' },
  args: { view: { status: 'unavailable' } },
} satisfies Meta<typeof OwnCurrentScheduleCard>;
export default meta;
type Story = StoryObj<typeof meta>;
const empty = {
  status: 'visible-current-plan',
  window: { fromDateJst: '2028-02-01', untilDateJstExclusive: '2028-03-01' },
  segments: [],
} as const;
export const Unavailable: Story = {};
export const VisibleEmpty: Story = { args: { view: empty } };
export const PlannedAndCancelled: Story = {
  args: { view: { ...empty, segments: [{
    status: 'current-plan', startAt: '2028-02-28T23:00:01.000000Z', endAt: '2028-02-29T00:00:00.120000Z',
  }, {
    status: 'cancelled', startAt: '2028-02-29T03:00:00.000000Z', endAt: '2028-02-29T04:00:00.000000Z',
  }] } },
};

export const NarrowPlannedAndCancelled: Story = {
  ...PlannedAndCancelled,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const name of ['現行の予定', '取消済み']) {
      const group = within(canvas.getByRole('region', { name }));
      await expect(group.getByRole('link', { name: /この日の確定予定/ })).toHaveAttribute('href',
        '/app/attendance-v2/me/confirmed-schedule?month=2028-02&date=2028-02-29#schedule-2028-02-29');
      await expect(group.getByRole('link', { name: /この日の実働/ })).toHaveAttribute('href',
        '/app/attendance-v2/me/actuals?month=2028-02&date=2028-02-29');
    }
  },
  render: args => <div style={{ width: 320, maxWidth: '100%' }}><OwnCurrentScheduleCard {...args} /></div>,
};

export const AcrossMonthBoundaries: Story = {
  args: { view: { ...empty, segments: [
    { status: 'current-plan', startAt: '2028-01-31T15:00:00.000000Z', endAt: '2028-01-31T21:00:00.000000Z' },
    { status: 'current-plan', startAt: '2028-02-29T13:00:00.000000Z', endAt: '2028-02-29T15:00:00.000000Z' },
  ] } },
};

export const DayFromConfirmedSchedule: Story = {
  args: { ...PlannedAndCancelled.args, date: '2028-02-29' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('2028-02-29')).toBeVisible();
    await expect(canvas.getByText(/08:00:01$/)).toBeVisible();
    await expect(canvas.getByText(/09:00:00\.12$/)).toBeVisible();
    await expect(canvas.getByRole('region', { name: '現行の予定' })).toBeVisible();
    await expect(canvas.getByRole('region', { name: '取消済み' })).toBeVisible();
    await expect(canvas.queryByRole('link')).toBeNull();
  },
};

export const GapBeforePublishedPlan: Story = {
  args: { date: '2028-02-29', view: { ...empty, segments: [
    { status: 'current-plan', startAt: '2028-02-28T13:00:00.000000Z', endAt: '2028-02-28T16:30:00.000000Z' },
    { status: 'cancelled', startAt: '2028-02-28T18:00:00.000000Z', endAt: '2028-02-28T21:00:00.000000Z' },
    { status: 'current-plan', startAt: '2028-02-28T23:00:00.000000Z', endAt: '2028-02-29T02:00:00.000000Z' },
  ] } },
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    const summary = canvas.getByText('この日に始まる予定の直前の空き時間');
    await userEvent.click(summary);
    const details = within(summary.parentElement!);
    await expect(details.getByRole('listitem')).toHaveTextContent('6時間30分');
  },
};
