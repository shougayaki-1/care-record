import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, within } from 'storybook/test';
import { MonthCloseTicketSummary } from './MonthCloseReviewSummary';
import type { MonthBatchView } from './inbox/month/monthCloseBatch';

const statuses = ['ready','incomplete','ambiguous','held','no-password','ready'] as const;
const rows = statuses.map((status, i): MonthBatchView['rows'][number] => ({ status, workerLabel: '合成' + i,
  officeLabel: '架空', expiresAt: '2099-04-01T00:00:00Z', href: '/fictional-' + i }));
const meta = { title: 'Attendance V2/初回月締め事前検査の内訳', component: MonthCloseTicketSummary, args: { rows } } satisfies Meta<typeof MonthCloseTicketSummary>;
export default meta;
type Story = StoryObj<typeof meta>;
export const MixedReadOnly: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('確定対象')).toBeVisible();
    await expect(canvas.getByText('2件')).toBeVisible();
    for (const label of ['未確認日あり','同名・重複票の保留','根拠照合の保留','本人確認方法の保留']) {
      await expect(canvas.getByText(label)).toBeVisible();
    }
    await expect(canvas.getByText(/未発行の票や事業所全体の状況は含みません/)).toBeVisible();
    await expect(canvas.queryByRole('button')).toBeNull();
  },
};
