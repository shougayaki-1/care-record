import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, within } from 'storybook/test';
import { ApprovedCorrectionReadback } from './ApprovedCorrectionReadback';
const meta = { title: 'Attendance V2/承認済み訂正の読み取り', component: ApprovedCorrectionReadback,
  args: { view: { changes: [ { workDate: '2028-02-02', oldSeconds: 3600, newSeconds: 7200 },
    { workDate: '2028-02-29', oldSeconds: 3600, newSeconds: 0 } ] } } } satisfies Meta<typeof ApprovedCorrectionReadback>;
export default meta;
type Story = StoryObj<typeof meta>;
export const EqualTotal: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByRole('listitem')).toHaveLength(2);
    await expect(canvas.getByText(/訂正日全体の実働に増減はありません/)).toBeVisible();
    await expect(canvas.getByText(/訂正承認後：確認済みの非勤務/)).toBeVisible();
    await expect(canvas.queryByRole('button')).toBeNull();
  },
};
export const SingleDay: Story = { args: { view: { workDate: '2028-02-02', oldSeconds: 3600, newSeconds: 7200 } } };
