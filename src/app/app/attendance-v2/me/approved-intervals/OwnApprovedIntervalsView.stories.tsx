import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, within } from 'storybook/test';
import { OwnApprovedIntervalsView } from './OwnApprovedIntervalsView';

const meta = {
  component: OwnApprovedIntervalsView,
  args: { month: '2026-06', date: '2026-06-11', view: { state: 'approved', workedSeconds: 25200, breakSeconds: 3600,
    intervals: [{ kind: 'work', startSecond: 32400, endSecond: 43200 }, { kind: 'break', startSecond: 43200, endSecond: 46800 },
      { kind: 'work', startSecond: 46800, endSecond: 61200 }] } },
} satisfies Meta<typeof OwnApprovedIntervalsView>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Approved: Story = {
  args: { canCorrect: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('link', { name: 'この日の勤務を訂正する' })).toHaveAttribute('href',
      '/app/attendance-v2/me/manual/2026-06-11/revision');
    await expect(canvas.getByText('休憩：12:00〜13:00')).toBeVisible();
    await expect(canvas.getByRole('link', { name: '同じ日の実働に戻る' })).toHaveAttribute('href',
      '/app/attendance-v2/me/actuals?month=2026-06&date=2026-06-11');
  },
};

export const AwaitingApproval: Story = {
  args: { view: { state: 'not-approved' } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('alert')).toHaveTextContent('現在の承認済み区間は表示しません');
    await expect(canvas.queryByRole('list')).toBeNull();
  },
};

export const ExactSecondsAndEndOfDay: Story = {
  args: { view: { state: 'approved', workedSeconds: 3, breakSeconds: null,
    intervals: [{ kind: 'work', startSecond: 86397, endSecond: 86400 }] } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('勤務：23:59:57〜24:00')).toBeVisible();
    await expect(canvas.queryByText(/23:59:57:57/)).toBeNull();
  },
};
