import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, within } from 'storybook/test';
import { ObservedWorkRunsPanel } from './ObservedWorkRunsPanel';
import type { SelfVerifiedDay } from '../self-actuals/selfVerifiedActuals';

const dateAt = (day: number) => `2026-09-${String(day).padStart(2, '0')}`;
const days: SelfVerifiedDay[] = Array.from({ length: 30 }, (_, i) => {
  const date = dateAt(i + 1);
  if ([0, 1, 3, 4].includes(i)) return { date, state: 'verified-work', seconds: 3600 };
  if (i === 5) return { date, state: 'confirmed-nonwork', seconds: 0 };
  if (i >= 15) return { date, state: 'future' };
  return { date, state: 'unknown', reason: 'no-confirmed-evidence' };
});
const meta = {
  title: 'Attendance V2/Observed work day runs', component: ObservedWorkRunsPanel,
  args: { result: { days, selectedDate: null, verifiedDayCount: 5, verifiedSubtotalSeconds: 14400, coveredMonth: false } },
} satisfies Meta<typeof ObservedWorkRunsPanel>;
export default meta;
type Story = StoryObj<typeof meta>;
export const IncompleteMonth: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('この表示範囲で最長：2日（確認済みの日だけ）')).toBeVisible();
    await expect(canvas.getByText(/前：対象月外（未照合）、後：未確認の日/)).toBeVisible();
    await expect(canvas.getByText(/36協定の上限は未評価/)).toBeVisible();
  },
};
