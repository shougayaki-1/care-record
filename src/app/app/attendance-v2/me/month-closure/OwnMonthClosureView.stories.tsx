import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, within } from 'storybook/test';
import { OwnMonthClosureView } from './OwnMonthClosureView';

const meta = {
  component: OwnMonthClosureView,
  args: { month: '2026-06', label: '2026年6月', state: 'current', canReturnToDashboard: true,
    adjacent: { previousMonth: '2026-05', nextMonth: '2026-07' } },
} satisfies Meta<typeof OwnMonthClosureView>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Recalculating: Story = { args: { progress: 'running' } };
export const RetryNeeded: Story = { args: { progress: 'failed' } };
export const Confirmed: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('heading', { name: '現在の勤怠の締めを確認できました' })).toBeVisible();
    await expect(canvas.getByRole('link', { name: '同じ月の実働を開く' })).toHaveAttribute('href',
      '/app/attendance-v2/me/actuals?month=2026-06');
    await expect(canvas.getByRole('link', { name: '前の月' })).toHaveAttribute('href', '/app/attendance-v2/me/month-closure?month=2026-05');
    await expect(canvas.getByRole('link', { name: '次の月' })).toHaveAttribute('href', '/app/attendance-v2/me/month-closure?month=2026-07');
    await expect(canvas.getByRole('link', { name: '同じ月のマイ勤怠へ戻る' })).toHaveAttribute('href', '/app/attendance-v2/me?month=2026-06');
    await userEvent.click(canvas.getByRole('button', { name: /架空例で見る/ }));
    await userEvent.click(canvas.getByRole('radio', { name: '締め解除後' }));
    await expect(canvas.getByRole('status')).toHaveTextContent('初回の締め（第1版）：8時間0分');
    await userEvent.click(canvas.getByRole('radio', { name: '訂正後の実働を確認できない' }));
    await expect(canvas.getByRole('status')).not.toHaveTextContent('0時間30分増加');
    await userEvent.click(canvas.getByRole('radio', { name: '再締め完了' }));
    await expect(canvas.getByRole('status')).toHaveTextContent('再締め（第2版）：8時間30分');
    await userEvent.click(canvas.getByRole('button', { name: '架空履歴を閉じる' }));
  },
};
export const OnlyCurrentMonth: Story = {
  args: { canReturnToDashboard: false, adjacent: { previousMonth: null, nextMonth: null } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole('link', { name: /前の月|次の月|マイ勤怠/ })).toBeNull();
    await expect(canvas.getByRole('link', { name: '同じ月の実働を開く' })).toBeVisible();
  },
};
export const Reopened: Story = {
  args: { state: 'reopened' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('heading', { name: '再締めを待っています' })).toBeVisible();
    await expect(canvas.queryByText('現在の勤怠の締めを確認できました')).toBeNull();
  },
};
export const PreviousSealWithoutConfirmation: Story = {
  args: { state: 'retained-unverified' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/現在の承認済み実働と前回の締めの照合ができていません/)).toBeVisible();
    await expect(canvas.queryByText(/0時間/)).toBeNull();
  },
};
