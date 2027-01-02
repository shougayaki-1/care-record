import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { ShiftMonthClearDialog, ShiftMonthPreviewDialog } from './ShiftMonthDialogs';
const meta = { title: 'Shifts/Manage/MonthPreview', component: ShiftMonthPreviewDialog,
  args: { open: true, targetMonth: '2026-11', mastersReady: true, onClose: fn(), onConfirm: fn(),
    previewDetails: { total: 4, details: [
      { title: '夜勤', count: 3, isOvernight: true }, { title: '日勤', count: 1, isOvernight: false },
    ], occurrences: [
      { key: 'night::2026-11-01', day: '2026-11-01', title: '夜勤', startAt: '2026-11-01T13:00:00.000Z', endAt: '2026-11-01T21:00:00.000Z', isOvernight: true },
      { key: 'day::2026-11-01', day: '2026-11-01', title: '日勤', startAt: '2026-11-01T00:00:00.000Z', endAt: '2026-11-01T01:00:00.000Z', isOvernight: false },
      { key: 'night::2026-11-08', day: '2026-11-08', title: '夜勤', startAt: '2026-11-08T13:00:00.000Z', endAt: '2026-11-08T21:00:00.000Z', isOvernight: true },
      { key: 'night::2026-11-30', day: '2026-11-30', title: '夜勤', startAt: '2026-11-30T13:00:00.000Z', endAt: '2026-11-30T21:00:00.000Z', isOvernight: true },
    ] } },
} satisfies Meta<typeof ShiftMonthPreviewDialog>;
export default meta;
type Story = StoryObj<typeof meta>;
export const Normal: Story = { play: async ({ args }) => {
  const dialog = within(await within(document.body).findByRole('dialog'));
  await waitFor(() => expect(dialog.getByText(/展開予定の総シフト数： 4 件/)).toBeVisible());
  const daily = within(dialog.getByRole('region', { name: '選択日の展開候補' }));
  await expect(daily.getByText(/22:00 〜 翌日 06:00（日またぎ夜勤）/)).toBeVisible();
  await expect(daily.getByText('日勤')).toBeVisible();
  await expect(args.onConfirm).not.toHaveBeenCalled();
  const last = await dialog.findByLabelText('2026-11-30：展開候補1件');
  await userEvent.click(last);
  await expect(daily.getByRole('status')).toHaveTextContent('2026-11-30');
  await expect(daily.queryByText('日勤')).not.toBeInTheDocument();
  await expect(args.onConfirm).not.toHaveBeenCalled();
  await expect(dialog.getByRole('button', { name: '確定してカレンダーに展開' })).toHaveClass('MuiButton-colorPrimary');
  await userEvent.click(dialog.getByRole('button', { name: '確定してカレンダーに展開' })); await expect(args.onConfirm).toHaveBeenCalledOnce();
} };
export const CancelPreview: Story = { play: async ({ args }) => {
  const dialog = within(await within(document.body).findByRole('dialog'));
  await userEvent.click(dialog.getByRole('button', { name: '閉じる' }));
  await expect(args.onClose).toHaveBeenCalledOnce(); await expect(args.onConfirm).not.toHaveBeenCalled();
} };
export const Empty: Story = { args: { previewDetails: { total: 0, details: [], occurrences: [] } }, play: async () => {
  const dialog = within(await within(document.body).findByRole('dialog'));
  await waitFor(() => expect(dialog.getByText(/総シフト数： 0 件/)).toBeVisible());
} };
export const MasterUnavailable: Story = { args: { mastersReady: false }, play: async () => {
  await expect(within(await within(document.body).findByRole('dialog')).getByRole('button', { name: '確定してカレンダーに展開' })).toBeDisabled();
} };
export const ClearMonth: Story = { render: args => <ShiftMonthClearDialog open targetMonth={args.targetMonth} clearMode="unmodified"
  onModeChange={fn()} onClose={args.onClose} onConfirm={args.onConfirm} />,
  play: async ({ args }) => {
    const dialog = within(await within(document.body).findByRole('dialog'));
    await expect(dialog.getByRole('radio', { name: /未変更のシフトだけ消す/ })).toBeChecked();
    await expect(dialog.getByRole('radio', { name: /全部一括消去する/ })).not.toBeChecked();
    await userEvent.click(dialog.getByRole('button', { name: 'キャンセル' }));
    await expect(args.onClose).toHaveBeenCalledOnce(); await expect(args.onConfirm).not.toHaveBeenCalled();
  },
};
