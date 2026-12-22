import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, within } from 'storybook/test';
import { AttendanceBoundaryComparison } from './AttendanceBoundaryComparison';
import { syntheticComparisonFixture } from './syntheticComparisonFixture';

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
