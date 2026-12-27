import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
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
    const popup = within(canvasElement.ownerDocument.body);
    const choose = async (name: string) => {
      await userEvent.click(canvas.getByRole('combobox', { name: '確認事項で絞り込む' }));
      await userEvent.click(await popup.findByRole('option', { name }));
    };
    await choose('申告区間の空白（1件）');
    await expect(canvas.getByText(/2件中1件/)).toBeVisible();
    await expect(canvas.getByText('通常の合成職員')).not.toBeVisible();
    await expect(canvas.getByRole('button', { name: '差し戻す' })).toBeEnabled();
    await choose('読込時に独立確認可能（1件）');
    await expect(canvas.getByText('確認の合成職員')).not.toBeVisible();
    await expect(canvas.getByRole('button', { name: 'この申告を独立確認' })).toBeEnabled();
    await choose('すべての表示済み申告（2件）');
    await expect(canvas.getByRole('button', { name: 'この申告を独立確認' })).toBeEnabled();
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
    await userEvent.click(canvas.getByRole('button', { name: '差し戻す' }));
    const dialog = within(await within(canvasElement.ownerDocument.body).findByRole('dialog'));
    await waitFor(() => expect(dialog.getByText('勤務日：2026-06-10（日本時間）')).toBeVisible());
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(dialog.getByRole('combobox', { name: /差し戻し理由/ }));
    await userEvent.click(await body.findByRole('option', { name: '勤務区間をすべて確認できない' }));
    await userEvent.click(dialog.getByRole('button', { name: '差し戻しを記録' }));
    await expect(await canvas.findByText(/申告を差し戻しました/)).toBeVisible();
    await expect(canvas.getByRole('heading', { name: '照合用の合成職員：版 1' })).toHaveFocus();
    await userEvent.tab();
    await expect(canvas.getByRole('link', { name: 'この日の確認案件を再読み込み' })).toHaveFocus();
  },
};

export const PendingOutsideVisits: Story = {
  args: {
    tasks: [{
      key: 'pending-outside', review: fn(async () => 'confirmed' as const),
      view: {
        workerLabel: '確認用の合成職員', source, canConfirm: true, canReturn: true,
        current: { ...current, intervals: [
          ...current.intervals, { kind: 'work', category: 'internal', startSecond: 36000, endSecond: 36900 },
        ] },
      },
    }],
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole('heading', { name: '提供時間帯以外の申告勤務（独立確認前）' })).toBeVisible();
    await expect(canvas.getByText('10:00:00〜10:15:00（日本時間） 内勤')).toBeVisible();
    await expect(canvas.getByText('提供時間帯以外の申告合計：0時間15分')).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: 'この申告を独立確認' }));
    const dialog = within(await within(canvasElement.ownerDocument.body).findByRole('dialog'));
    await waitFor(() => expect(dialog.getByText('10:00:00〜10:15:00（日本時間） 内勤')).toBeVisible());
    await expect(dialog.getByText('提供時間帯以外の申告合計：0時間15分')).toBeVisible();
    await userEvent.click(dialog.getByRole('button', { name: '確認に戻る' }));
    await expect(args.tasks[0].review).not.toHaveBeenCalled();
  },
};

export const ContinueAfterConfirmation: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: 'この申告を独立確認' }));
    const popup = within(canvasElement.ownerDocument.body);
    const dialog = within(await popup.findByRole('dialog'));
    await userEvent.click(dialog.getByRole('button', { name: '独立確認を記録' }));
    await expect(await canvas.findByText(/申告を独立確認しました/)).toBeVisible();
    const label = '一覧で次に確認できる申告へ移動';
    await userEvent.click(canvas.getByRole('combobox', { name: '確認事項で絞り込む' }));
    await userEvent.click(await popup.findByRole('option', { name: '読込時に独立確認可能（1件）' }));
    await expect(canvas.queryByRole('button', { name: label })).not.toBeInTheDocument();
    await expect(canvas.getByText(/表示中0件（絞り込み外1件）/)).toBeVisible();
    await userEvent.click(canvas.getByRole('button', { name: '絞り込みを解除して次の申告へ移動' }));
    await expect(canvas.getByText(/2件中2件/)).toBeVisible();
    await expect(canvas.getByRole('heading', { name: '確認の合成職員' })).toHaveFocus();
    await expect(args.tasks[1].review).not.toHaveBeenCalled();
  },
};

export const OutsideFilter: Story = {
  args: { tasks: [...meta.args.tasks, ...PendingOutsideVisits.args!.tasks!] },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('combobox', { name: '確認事項で絞り込む' }));
    await userEvent.click(await within(canvasElement.ownerDocument.body).findByRole('option', {
      name: '提供時間帯以外の申告勤務あり（1件）',
    }));
    await expect(canvas.getByRole('heading', { name: '確認用の合成職員' })).toBeVisible();
    await expect(canvas.queryByRole('heading', { name: '通常の合成職員' })).not.toBeInTheDocument();
    await expect(canvas.getByText('提供時間帯以外の申告合計：0時間15分')).toBeVisible();
    await expect(args.tasks[2].review).not.toHaveBeenCalled();
  },
};

export const BatchConfirmation: Story = {
  args: { tasks: [
    ...meta.args.tasks,
    { key: 'another', view: { ...meta.args.tasks[0].view, workerLabel: '追加の合成職員' },
      review: fn(async () => 'confirmed' as const) },
  ] },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole('button', { name: '一括確認の対象を選ぶ' }));
    const dialog = within(await within(canvasElement.ownerDocument.body).findByRole('dialog'));
    await waitFor(() => expect(dialog.getByText(/対象外：.*申告区間の空白/)).toBeVisible());
    await expect(dialog.getByRole('button', { name: '選択した0件の独立確認を記録' })).toBeDisabled();
    for (const box of dialog.getAllByRole('checkbox')) await userEvent.click(box);
    await userEvent.click(dialog.getByRole('button', { name: '選択した2件の独立確認を記録' }));
    await expect(await dialog.findByText(/独立確認成功2件/)).toBeVisible();
    await expect(args.tasks[1].review).not.toHaveBeenCalled();
    await userEvent.click(dialog.getByRole('button', { name: '一覧に戻る' }));
    await waitFor(() => expect(canvas.getAllByText(/申告を独立確認しました/)).toHaveLength(2));
  },
};
