import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, within } from 'storybook/test';
import { ConfirmedPlanVersions } from './ConfirmedPlanVersions';

const first = {
  version: 3,
  proposedAt: '2028-02-01T00:00:00Z', confirmedAt: '2028-02-01T00:15:00Z',
  plan: { kind: 'scheduled' as const, intervals: [{ startSecond: 32400, endSecond: 36000 }] },
};
const latest = { ...first,
  version: 7, proposedAt: '2028-02-28T15:00:00Z', confirmedAt: '2028-02-28T15:15:00Z',
  plan: { kind: 'scheduled' as const, intervals: [{ startSecond: 32400, endSecond: 39601 }] },
};
const meta = {
  title: 'Attendance V2/確定予定の版差', component: ConfirmedPlanVersions,
  parameters: { layout: 'padded' }, args: { original: first, latest },
} satisfies Meta<typeof ConfirmedPlanVersions>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ExtendedPlan: Story = {
  render: args => <div style={{ width: 320, maxWidth: '100%' }}><ConfirmedPlanVersions {...args} /></div>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('追加された時間帯：10:00〜11:00:01')).toBeVisible();
    await expect(canvas.getByRole('heading', { name: '最新の確定版（版 7・日本時間）' })).toBeVisible();
    await expect(canvas.getByText('2028/02/29 0:00')).toBeVisible();
    await expect(canvas.getByText('2028/02/29 0:15')).toBeVisible();
    await expect(canvas.queryByRole('button')).not.toBeInTheDocument();
  },
};
export const Cancelled: Story = { args: { latest: { ...latest, plan: { kind: 'cancelled', intervals: [] } } } };
export const FirstOnly: Story = { args: { original: null, latest: first } };
export const SameCoverageSplit: Story = { args: { latest: { ...latest, plan: { kind: 'scheduled', intervals: [
  { startSecond: 32400, endSecond: 34200 }, { startSecond: 34200, endSecond: 36000 },
] } } } };
