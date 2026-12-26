import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, within } from 'storybook/test';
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
const daily = { seconds: 3_600, intervals: [{ startSecond: day + 18 * 3_600, endSecond: day + 19 * 3_600 }] };
const empty = { seconds: 0, intervals: [] };
const candidate = { ...daily, daily, additionalWeekly: empty, independentWeekly: empty,
  dailyWeeklyIntersection: empty, dailyWeeklyUnion: daily };
const intervals = [
  { key: 'fixture-1', kind: 'confirmed-work' as const, startSecond: day + 9 * 3_600, endSecond: day + 12 * 3_600 },
  { key: 'fixture-2', kind: 'confirmed-break' as const, startSecond: day + 12 * 3_600, endSecond: day + 13 * 3_600 },
  { key: 'fixture-3', kind: 'confirmed-work' as const, startSecond: day + 13 * 3_600, endSecond: day + 19 * 3_600 },
];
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

const monday = Date.parse('2026-12-14T00:00:00+09:00') / 1_000;
function period(offset: number, start: number, end: number) {
  const midnight = monday + offset * 86_400;
  return { startSecond: midnight + start * 3_600, endSecond: midnight + end * 3_600 };
}
const mon = period(0, 18, 20), fri = period(4, 16, 18), sat = period(5, 9, 11);
const t15 = {
  daily: { seconds: 7_200, intervals: [mon] },
  additionalWeekly: { seconds: 7_200, intervals: [sat] },
  seconds: 14_400, intervals: [mon, sat],
  independentWeekly: { seconds: 14_400, intervals: [fri, sat] },
  dailyWeeklyIntersection: empty,
  dailyWeeklyUnion: { seconds: 21_600, intervals: [mon, fri, sat] },
};
export const ReferenceUnionExceedsCandidate: Story = {
  args: { view: {
    status: 'anonymous-comparison',
    intervals: [20, 18, 18, 18, 18, 11].flatMap((end, i) => end === 11 ? [
      { key: 'saturday', kind: 'confirmed-work' as const, ...period(i, 9, 11) },
    ] : [
      { key: 'morning-' + i, kind: 'confirmed-work' as const, ...period(i, 9, 12) },
      { key: 'break-' + i, kind: 'confirmed-break' as const, ...period(i, 12, 13) },
      { key: 'afternoon-' + i, kind: 'confirmed-work' as const, ...period(i, 13, end) },
    ]),
    referenceComparison: { startedWeek: t15, calendarWeek: t15, v1: { status: 'not-observed' } },
  } },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByText('候補A：始業週：4時間', { selector: 'p' })).toBeVisible();
    const reference = within(canvas.getByRole('region', { name: '候補A：始業週の参考値' }));
    await expect(reference.getByText('6時間')).toBeVisible();
    const summary = canvas.getByText('対象区間を確認（日本時間）');
    summary.focus();
    await userEvent.keyboard('{Enter}');
    const additional = within(canvas.getByRole('region', { name: '候補A：始業週の追加週次（U）' }));
    await expect(additional.getByRole('listitem')).toHaveTextContent('2026/12/19 09:00:00〜2026/12/19 11:00:00');
    await userEvent.keyboard('{Enter}');
    await expect(summary).toHaveFocus();
    await expect(summary.closest('details')).not.toHaveAttribute('open');
  },
};
