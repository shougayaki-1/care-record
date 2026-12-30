import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import { AttendanceBoundaryComparison } from './AttendanceBoundaryComparison';
import { syntheticComparisonFixture, syntheticV1V2Fixture } from './syntheticComparisonFixture';

const meta = {
  title: 'Attendance/WeekBoundaryComparison',
  component: AttendanceBoundaryComparison,
  parameters: { layout: 'padded' },
  args: { result: syntheticComparisonFixture('crossing') },
} satisfies Meta<typeof AttendanceBoundaryComparison>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WeekAndMonthBoundary: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('table', { name: '異なる週帰属の根拠' })).toBeVisible();
    await userEvent.click(canvas.getByText('日次・週次の対象区間を確認（日本時間）'));
    await expect(canvas.getByRole('region', { name: '候補A：始業週' })).toBeVisible();
  },
};

export const Narrow: Story = {
  render: (args) => <div style={{ width: 320, maxWidth: '100%' }}><AttendanceBoundaryComparison {...args} /></div>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const comparison = canvas.getByRole('region', { name: '時間外の比較候補' });
    await expect(comparison).toHaveAttribute('tabindex', '0');
    await expect(comparison).toBeVisible();
    // Long interval strings may wrap; the card itself must not expand past 320px.
    await expect(comparison.getBoundingClientRect().width).toBeLessThanOrEqual(320);
  },
};

export const Held: Story = {
  args: { result: syntheticComparisonFixture('held') },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('status')).toHaveTextContent('比較保留');
    await expect(canvas.queryByRole('table')).not.toBeInTheDocument();
  },
};

export const Empty: Story = { args: { result: syntheticComparisonFixture('empty') } };

// Existing calculators run only to prepare the story data.
export const SingleShiftLegacyAndCandidate: Story = { args: syntheticV1V2Fixture('T02') };
export const SplitDayLegacyAndCandidate: Story = {
  args: syntheticV1V2Fixture('T03'),
  play: async ({ canvas, userEvent }) => {
    const totals = within(canvas.getByRole('region', { name: '従来集計と候補の合計差' }));
    await expect(totals.getByText('従来集計の観測合計（分単位）：4時間')).toBeVisible();
    await expect(totals.getAllByText('−2時間')).toHaveLength(2);
    await expect(totals.getByText(/従来集計の対象区間は未照合です/)).toBeVisible();
    const summary = canvas.getByText('日次・週次の対象区間を確認（日本時間）');
    await userEvent.click(summary);
    await expect(summary.closest('details')).toHaveAttribute('open');
    const a = within(canvas.getByRole('region', { name: '候補A：始業週' }));
    await expect(a.getByText('比較用の時間外候補（D＋U）')).toBeVisible();
    summary.focus();
    await expect(summary).toHaveFocus();
    // A synthetic keypress doesn't activate a native summary. Use Playwright's
    // keyboard in the browser suite; the standalone preview has no driver.
    if (import.meta.env.MODE === 'test') {
      const { userEvent: browser } = await import('vitest/browser');
      await browser.keyboard('{Enter}');
    } else {
      await userEvent.click(summary);
    }
    await waitFor(() => expect(summary.closest('details')).not.toHaveAttribute('open'));
    await expect(summary).toHaveFocus();
    await userEvent.click(summary);
    await expect(summary.closest('details')).toHaveAttribute('open');
    await expect(a.getByText('比較用の時間外候補（D＋U）')).toBeVisible();
  },
};
export const WeeklyUnionDiffers: Story = { args: syntheticV1V2Fixture('T15') };
export const WeeklyUnionMatchesCandidate: Story = { args: syntheticV1V2Fixture('T16') };
export const ZeroLegacyTotal: Story = { args: syntheticV1V2Fixture('zero') };
