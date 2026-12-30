import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, within } from 'storybook/test';
import { OwnConfirmedScheduleView } from './OwnConfirmedScheduleView';

const meta = {
  id: 'attendance-v2-own-confirmed-schedule-versions', title: 'Attendance V2/本人の確定予定と版',
  component: OwnConfirmedScheduleView, parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof OwnConfirmedScheduleView>;
export default meta;
type Story = StoryObj<typeof meta>;

const month = '2028-02';
const path = '/app/attendance-v2/me/confirmed-schedule';
const original = { version: 2, proposedAt: '2028-02-01T00:00:00Z', confirmedAt: '2028-02-01T02:00:00Z',
  plan: { kind: 'scheduled' as const, intervals: [{ startSecond: 32400, endSecond: 64800 }] } };
const latest = { version: 15, proposedAt: '2028-02-15T00:00:00Z', confirmedAt: '2028-02-15T01:00:00Z',
  plan: { kind: 'cancelled' as const, intervals: [] } };
const selected = { month, dates: [
  { day: '2028-02-28', original: null, latest: original },
  { day: '2028-02-29', original, latest },
] };

export const Month: Story = { args: { selected, date: null, path } };
export const SelectedDate: Story = {
  name: '同じ日の初版と取消版を確認して月一覧へ戻る', args: { selected, date: '2028-02-29', path },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await expect(screen.getByRole('heading', { name: '最初の確定版（版 2・日本時間）' })).toBeVisible();
    await expect(screen.getByRole('heading', { name: '最新の確定版（版 15・日本時間）' })).toBeVisible();
    await expect(screen.getByRole('link', { name: '同じ月の確定予定一覧へ戻る' }))
      .toHaveAttribute('href', path + '?month=2028-02#schedule-2028-02-29');
    await expect(screen.queryByRole('heading', { name: '2028年2月28日' })).not.toBeInTheDocument();
  },
};
export const UnpublishedDay: Story = { name: '未登録は取消・勤務なしではない', args: { selected, date: '2028-02-01', path } };
