import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, within } from 'storybook/test';
import { OwnVisitReferencePanel } from './OwnVisitReferencePanel';
import { projectOwnVisitReference } from './ownVisitReference';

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

// Use the same projection as the page rather than hand-entering reference totals.
export const SeveralGapsAndOverlaps: Story = {
  args: { view: projectOwnVisitReference({
    workDate: day, status: 'observed', incomplete: false, intervals: [
      [28800, 32400], [30600, 31800], [31200, 31500], // three overlapping records
      [33600, 37200], [35400, 37801], [43201, 46801],
    ],
  }, day) },
  play: async ({ canvasElement }) => {
    const view = within(canvasElement);
    const disclosure = view.getByText('提供記録6件の時間帯');
    await expect(disclosure.closest('details')).not.toHaveAttribute('open');
    await expect(view.getByRole('heading', { name: '提供記録が重なる時間帯：2区間・計50分' })).toBeVisible();
    await expect(view.getByRole('heading', { name: '表示した記録の間隔（未分類）：2区間・計1時間50分' })).toBeVisible();
    await userEvent.click(disclosure);
    await expect(view.getByText('08:00〜09:00（1時間）')).toBeVisible();
  },
};
