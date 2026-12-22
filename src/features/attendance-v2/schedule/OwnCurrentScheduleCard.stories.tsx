import type { Meta, StoryObj } from '@storybook/nextjs-vite';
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
  shifts: [], completeness: 'visible-own-current-rows-only',
  originalPublished: 'unavailable', formalScheduledTime: 'unavailable', advanceDesignation: 'unavailable',
} as const;
export const Unavailable: Story = {};
export const VisibleEmpty: Story = { args: { view: empty } };
export const PlannedAndCancelled: Story = {
  args: { view: { ...empty, shifts: [{
    key: 'schedule-0', status: 'current-plan', segments: [{ startAt: '2028-02-29T08:00:00+09:00', endAt: '2028-02-29T09:00:00+09:00' }],
  }, {
    key: 'schedule-1', status: 'cancelled', segments: [{ startAt: '2028-02-29T12:00:00+09:00', endAt: '2028-02-29T13:00:00+09:00' }],
  }] } },
};

export const NarrowPlannedAndCancelled: Story = {
  ...PlannedAndCancelled,
  render: args => <div style={{ width: 320, maxWidth: '100%' }}><OwnCurrentScheduleCard {...args} /></div>,
};

export const AcrossMonthBoundaries: Story = {
  args: { view: { ...empty, shifts: [
    { key: 'incoming', status: 'current-plan', segments: [
      { startAt: '2028-01-31T22:00:00+09:00', endAt: '2028-02-01T06:00:00+09:00' },
    ] },
    { key: 'outgoing', status: 'current-plan', segments: [
      { startAt: '2028-02-29T22:00:00+09:00', endAt: '2028-03-01T06:00:00+09:00' },
    ] },
  ] } },
};
