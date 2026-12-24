import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { VisitGapComparisonCard } from './VisitGapComparisonCard';

const meta = {
  title: 'Attendance/VisitGapComparison',
  component: VisitGapComparisonCard,
  parameters: { layout: 'padded' },
  args: { view: { status: 'unavailable' } },
} satisfies Meta<typeof VisitGapComparisonCard>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Unavailable: Story = {};
export const ConfirmedEmpty: Story = { args: { view: { status: 'available', items: [] } } };
export const ReadOnlyCandidate: Story = {
  args: {
    view: {
      status: 'available',
      items: [{ key: 'gap-0', startSecond: 1820358000, endSecond: 1820359200, seen: false, resolved: false,
        priority: 'routine', dueSecond: null, proposal: 'travel-candidate' }],
    },
  },
};

export const NarrowReadOnlyCandidate: Story = {
  ...ReadOnlyCandidate,
  render: args => <div style={{ width: 320, maxWidth: '100%' }}><VisitGapComparisonCard {...args} /></div>,
};
