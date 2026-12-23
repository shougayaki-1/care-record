import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { ManagerComparisonEvidence } from './ManagerComparisonEvidence';

const meta = {
  title: 'Attendance/ManagerComparisonEvidence',
  component: ManagerComparisonEvidence,
  parameters: { layout: 'padded' },
  args: { view: { status: 'held', reason: 'coverage' } },
} satisfies Meta<typeof ManagerComparisonEvidence>;
export default meta;
type Story = StoryObj<typeof meta>;
export const MissingEvidence: Story = {};
const day = Date.parse('2028-01-03T00:00:00+09:00') / 1_000;
const candidate = { seconds: 3_600, intervals: [{ startSecond: day + 18 * 3_600, endSecond: day + 19 * 3_600 }] };
const intervals = [{ key: 'fixture-1', kind: 'confirmed-work' as const,
  startSecond: day + 9 * 3_600, endSecond: day + 19 * 3_600 }];
export const AnonymousNoLegacyObservation: Story = {
  args: { view: { status: 'anonymous-comparison', intervals,
    referenceComparison: { startedWeek: candidate, calendarWeek: candidate, v1: { status: 'not-observed' } } } },
};
export const AnonymousSameTotalDifferentIntervals: Story = {
  args: { view: { status: 'anonymous-comparison', intervals,
    referenceComparison: {
      startedWeek: candidate, calendarWeek: candidate,
      v1: { status: 'reference-only', observation: {
        seconds: 3_600, intervals: [{ startSecond: day + 17 * 3_600, endSecond: day + 18 * 3_600 }],
      }, relation: { startedWeek: 'different', calendarWeek: 'different' } },
    } } },
};
