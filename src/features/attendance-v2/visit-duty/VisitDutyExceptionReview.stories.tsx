import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, within } from 'storybook/test';
import { AdminVisitDutyPanel } from './VisitDutyPanels';
import type { VisitDutyVisibleRecord, VisitDutyVisibleSource } from './visitDutyWeb';

const source: VisitDutyVisibleSource = { status: 'observed', intervals: [{ startSecond: 32400, endSecond: 36000 }] };
const current: VisitDutyVisibleRecord = { revision: 1, kind: 'work', complete: true, status: 'pending',
  eligibleForConfirmation: true, reviewReason: null, intervals: [{ kind: 'work', category: 'service', startSecond: 32400, endSecond: 36000 }] };
const meta = {
  title: 'Attendance V2/Visit duty exception review',
  component: AdminVisitDutyPanel,
  parameters: { layout: 'fullscreen' },
  args: {
    workDate: '2026-06-10', tasks: [
      { key: 'regular', view: { workerLabel: '通常の合成職員', source, current, canConfirm: true, canReturn: true }, review: fn(async () => 'confirmed' as const) },
      { key: 'exception', view: { workerLabel: '確認の合成職員', source,
        current: { ...current, complete: false, eligibleForConfirmation: false, intervals: [
          { kind: 'work', category: 'service', startSecond: 32400, endSecond: 34000 },
          { kind: 'work', category: 'travel', startSecond: 35001, endSecond: 36000 },
        ] }, canConfirm: false, canReturn: true }, review: fn(async () => 'returned' as const) },
    ],
  },
} satisfies Meta<typeof AdminVisitDutyPanel>;
export default meta;
type Story = StoryObj<typeof meta>;
export const CurrentDay: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('heading', { name: '確認事項のある申告' })).toBeVisible();
    await expect(canvas.getByText('09:26:40〜09:43:21（日本時間）')).toBeVisible();
    await expect(canvas.getByRole('heading', { name: 'その他の表示済み申告' })).toBeVisible();
    await expect(canvas.getAllByRole('button', { name: 'この申告を独立確認' })).toHaveLength(1);
  },
};
export const DirectionalMismatch: Story = {
  args: {
    tasks: [{
      key: 'mismatch', review: fn(async () => 'returned' as const),
      view: {
        workerLabel: '照合用の合成職員', source, canConfirm: false, canReturn: true,
        current: { ...current, eligibleForConfirmation: false,
          intervals: [{ kind: 'work', category: 'service', startSecond: 33000, endSecond: 36600 }] },
      },
    }],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('09:00:00〜09:10:00（日本時間）')).toBeVisible();
    await expect(canvas.getByText('10:00:00〜10:10:00（日本時間）')).toBeVisible();
    await expect(canvas.queryByRole('button', { name: 'この申告を独立確認' })).not.toBeInTheDocument();
    await expect(canvas.getByRole('button', { name: '差し戻す' })).toBeEnabled();
  },
};
