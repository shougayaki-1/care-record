import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fireEvent, userEvent, within } from 'storybook/test';
import { AllocationClaimList } from './AllocationClaimScreen';

const card = {
  caseId: 'a0000000-0000-4000-8000-000000000001', workerLabel: '合成職員', itemLabel: '合成距離',
  stage: 'submit', kind: 'expense', unit: 'distance', replacesPrior: false,
  workDate: '2026-06-20', periodFrom: '2026-06-01', periodUntil: '2026-07-01',
} as const;
const second = 'a0000000-0000-4000-8000-000000000002';
const meta = {
  title: 'Attendance V2/訪問・距離・実費の担当一覧',
  component: AllocationClaimList,
  args: { tasks: [card, { ...card, caseId: second, replacesPrior: true }], nextCursor: null },
} satisfies Meta<typeof AllocationClaimList>;
export default meta;

export const MatchReceipt: StoryObj<typeof meta> = {
  name: '同じ職員・同じ日の訂正受付を照合',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const field = canvas.getByRole('textbox', { name: /受付照合番号で絞り込む/ });
    await fireEvent.change(field, { target: { value: second } });
    await expect(canvas.getByRole('link', { name: '担当案件を確認' }))
      .toHaveAttribute('href', '/app/attendance-v2/allocation-claims/' + second);
    await expect(canvas.getByText(/訂正の受付です/)).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: '番号の絞り込みを解除' }));
    await expect(field).toHaveFocus();
    await expect(canvas.getAllByRole('link', { name: '担当案件を確認' })).toHaveLength(2);
  },
};
