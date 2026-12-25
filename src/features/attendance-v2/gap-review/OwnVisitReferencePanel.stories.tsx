import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { OwnVisitReferencePanel } from './OwnVisitReferencePanel';

const day = '2026-06-30';
const meta = {
  title: 'Attendance/OwnVisitReference',
  component: OwnVisitReferencePanel,
  parameters: { layout: 'padded' },
  args: { view: { state: 'held', workDate: day, reason: 'source-unconfirmed' } },
} satisfies Meta<typeof OwnVisitReferencePanel>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Unconfirmed: Story = {};
export const NoVisibleVisits: Story = {
  args: { view: { state: 'observed', workDate: day, incomplete: false, visits: [], gaps: [], overlaps: [], documentedSeconds: 0 } },
};
export const ObservedWithOverlap: Story = {
  args: { view: {
    state: 'observed', workDate: day, incomplete: false,
    visits: [[32400, 36000], [35100, 36900], [38100, 39600]], overlaps: [[35100, 36000]], gaps: [[36900, 38100]],
    documentedSeconds: 6000,
  } },
};
export const PartialNarrowScreen: Story = {
  args: { view: { state: 'observed', workDate: day, incomplete: true,
    visits: [[32400, 36000]], gaps: [], overlaps: [], documentedSeconds: 3600 } },
  render: args => <div style={{ width: 320, maxWidth: '100%' }}><OwnVisitReferencePanel {...args} /></div>,
};
