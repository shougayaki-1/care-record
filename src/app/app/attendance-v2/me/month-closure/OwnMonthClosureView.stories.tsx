import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, within } from 'storybook/test';
import { OwnMonthClosureView } from './OwnMonthClosureView';

const meta = {
  component: OwnMonthClosureView,
  args: { month: '2026-06', label: '2026年6月', state: 'current' },
} satisfies Meta<typeof OwnMonthClosureView>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Confirmed: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('heading', { name: '現在の勤怠の締めを確認できました' })).toBeVisible();
    await expect(canvas.getByRole('link', { name: '同じ月の実働を開く' })).toHaveAttribute('href',
      '/app/attendance-v2/me/actuals?month=2026-06');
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
