import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, within } from 'storybook/test';
import { NeutralPunchReviewReadback } from './NeutralPunchReviewReadback';
import { deriveNeutralPunchReview } from './neutralPunchReview';

const meta = { title: 'Attendance V2/Neutral punch review readback (synthetic only)', component: NeutralPunchReviewReadback,
  args: { status: deriveNeutralPunchReview().status } } satisfies Meta<typeof NeutralPunchReviewReadback>;
export default meta;
type Story = StoryObj<typeof meta>;
export const NotEvaluated: Story = { play: async ({ canvasElement }) => {
  await expect(within(canvasElement).getByText(/未評価/)).toBeVisible();
} };
export const NoSuggestion: Story = {
  args: { status: deriveNeutralPunchReview({ status: 'requested', reason: 'offline' }, 'review_only').status },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText(/追加確認の提案なし/)).toBeVisible();
  },
};
export const Suggested: Story = {
  args: { status: deriveNeutralPunchReview({ status: 'requested', reason: 'duplicate_signal' }, 'review_only').status },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(/確認候補あり/)).toBeVisible();
    await expect(canvas.getByText(/異常や違反を確定せず/)).toBeVisible();
    await expect(canvas.queryByRole('button')).toBeNull();
  },
};
