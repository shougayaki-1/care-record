import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, within } from 'storybook/test';
import { MonthCloseBatchPanel } from './MonthCloseBatchPanel';
import type { MonthBatchView } from './monthCloseBatch';

const inboxHref = '/app/attendance-v2/admin/closing/inbox';
const view: MonthBatchView = {
  month: '2024-02',
  rows: Array.from({ length: 3 }, (_, i) => ({
    status: i === 1 ? 'incomplete' : 'ready',
    officeLabel: '合成事業所',
    workerLabel: '合成職員' + (i + 1),
    href: '/app/attendance-v2/admin/closing/approved-month/00000000-0000-4000-8000-00000000000' + i,
    expiresAt: '2099-03-01T09:30:00+09:00',
    confirmedWorkedSeconds: i === 1 ? null : i === 0 ? 3600 : 0,
    days: Array.from({ length: 29 }, (_, j) => ({
      day: '2024-02-' + String(j + 1).padStart(2, '0'),
      state: j > 0 || i === 2 ? 'confirmed-nonwork' : i === 1 ? 'unconfirmed' : 'work',
      confirmedWorkedSeconds: j > 0 || i === 2 ? 0 : i === 1 ? null : 3600,
    })),
  })),
};
const meta = {
  title: 'Attendance V2/初回月締めの事前検査',
  component: MonthCloseBatchPanel,
  args: { view, inboxHref, action: async () => ({ rows: ['confirmed', 'excluded', 'changed'], inboxHref }) },
} satisfies Meta<typeof MonthCloseBatchPanel>;
export default meta;
type Story = StoryObj<typeof meta>;

export const KeepSuccess: Story = {
  name: '未確認日を保留し、競合した票だけを対象外にする',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/確定対象2件、保留1件/)).toBeVisible();
    await expect(canvas.getByText(/未確認の日が1日あります/)).toBeVisible();
    await expect(canvas.getByText(/確認済み実働 0時間0分0秒/)).toBeVisible();
    const consent = canvas.getByRole('checkbox', { name: /確定対象2件をすべて確認/ });
    await expect(consent).not.toBeChecked();
    await userEvent.click(consent);
    await userEvent.type(canvas.getByLabelText(/現在のパスワード/), 'synthetic');
    await userEvent.click(canvas.getByRole('button', { name: '本人確認して2件を締める' }));
    await expect(await canvas.findByText(/今回の締めを確認できたのは1件です/)).toBeVisible();
    await expect(canvas.getByText(/確定から除外しました/)).toBeVisible();
    await expect(canvas.queryByLabelText(/現在のパスワード/)).toBeNull();
  },
};
