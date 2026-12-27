import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fireEvent, fn, userEvent, waitFor, within } from 'storybook/test';
import { ManualCorrectionPanel } from './ManualCorrectionPanel';
import type { CorrectionAction, ManualCorrectionView } from './manualRevisionContract';

const meta = {
  id: 'attendance-v2-manual-correction',
  title: 'Attendance V2/手入力勤務の訂正',
  component: ManualCorrectionPanel,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof ManualCorrectionPanel>;
export default meta;
type Story = StoryObj<typeof meta>;

const day = '2028-02-29';
const review: ManualCorrectionView = {
  workDate: day, workerLabel: '合成職員', state: 'pending', reason: '勤務終了時刻を訂正',
  canReview: true, canSubmit: false, canWithdraw: false, heldForReseal: false,
  previousApprovedSeconds: 7200, proposedSeconds: 3600,
  rows: [{ kind: 'work', from: '18:00:00', until: '19:00:00' }],
};

export const ShorterDay: Story = {
  name: '独立審査・2時間から1時間に訂正',
  args: {
    view: review, action: fn<CorrectionAction>(async () => 'changed'),
    href: '/app/attendance-v2/initial-reviews/31100000-0000-4000-8000-000000000001/revision',
    back: '/app/attendance-v2/initial-reviews?workDate=' + day,
  },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await expect(screen.getByText('直近承認版との差：1時間0分減少')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: '承認を確認' }));
    await userEvent.click(screen.getByRole('button', { name: 'この訂正版を承認' }));
    await expect(await screen.findByRole('alert')).toHaveTextContent('再送せず');
    await expect(screen.queryByText(/直近承認版との差/)).not.toBeInTheDocument();
  },
};

export const LongerDay: Story = {
  name: '本人・休憩を除いて1時間増加',
  args: {
    view: { ...review, workerLabel: null, canReview: false, canWithdraw: true,
      previousApprovedSeconds: 21600, proposedSeconds: 25200,
      rows: [
        { kind: 'work', from: '09:00:00', until: '12:00:00' },
        { kind: 'break', from: '12:00:00', until: '13:00:00' },
        { kind: 'work', from: '13:00:00', until: '17:00:00' },
      ],
    },
    action: fn<CorrectionAction>(async () => 'withdrawn'),
    href: '/app/attendance-v2/me/manual/' + day + '/revision', back: '/app/attendance-v2/me/corrections?workDate=' + day,
  },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await expect(screen.getByText('直近承認版との差：1時間0分増加')).toBeVisible();
    await expect(screen.getByText('休憩区間の合計：1時間0分')).toBeVisible();
    await expect(screen.getByText('休憩：12:00:00 ～ 13:00:00')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: '取下げを確認' }));
    const field = screen.getByRole('textbox', { name: '取下げ理由' });
    await expect(field).toHaveFocus();
    fireEvent.change(field, { target: { value: '終了時刻を\n見直すため' } });
    await expect(field).toHaveAccessibleDescription(/1行で入力/);
    await expect(screen.getByRole('button', { name: 'この訂正申請を取り下げる' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: '戻る' }));
    await expect(screen.getByRole('button', { name: '取下げを確認' })).toHaveFocus();
    await expect(screen.queryByRole('button', { name: '承認を確認' })).not.toBeInTheDocument();
  },
};

export const ResubmitPreview: Story = {
  name: '差し戻し後・再提出前の実働確認',
  args: {
    view: { ...review, state: 'remanded', workerLabel: null, canReview: false, canSubmit: true,
      reason: '終了時刻を確認してください' },
    action: fn<CorrectionAction>(async () => 'submitted'),
    href: '/app/attendance-v2/me/manual/' + day + '/revision', back: '/app/attendance-v2/me/corrections?workDate=' + day,
  },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await userEvent.type(screen.getByRole('textbox', { name: '訂正理由' }), '終了時刻を確認しました');
    await userEvent.click(screen.getByRole('button', { name: '入力内容を確認' }));
    const dialog = within(await within(canvasElement.ownerDocument.body).findByRole('dialog'));
    await waitFor(() => expect(dialog.getByText('今回入力した実働（提出前）：1時間0分')).toBeVisible());
    await expect(dialog.getByText('直近承認版との差：1時間0分減少')).toBeVisible();
    await expect(dialog.getByRole('button', { name: '未承認として提出' })).toBeDisabled();
  },
};

export const InsertBreak: Story = {
  name: '勤務の途中に休憩を追加して実働差を確認',
  args: {
    ...ResubmitPreview.args,
    view: { ...review, state: 'approved', workerLabel: null, canReview: false, canSubmit: true,
      proposedSeconds: null, reason: null, rows: [{ kind: 'work', from: '18:00:00', until: '20:00:00' }] },
  },
  play: async ({ canvasElement, args }) => {
    const screen = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(screen.getByRole('button', { name: '区間1の途中に休憩を入れる' }));
    const form = within(await body.findByRole('dialog'));
    await fireEvent.change(form.getByLabelText(/休憩の開始/), { target: { value: '18:30:00' } });
    await fireEvent.change(form.getByLabelText(/休憩の終了/), { target: { value: '19:30:00' } });
    await userEvent.click(form.getByRole('button', { name: '勤務を前後に分ける' }));
    await waitFor(() => expect(body.queryByRole('dialog')).toBeNull());
    await userEvent.type(screen.getByRole('textbox', { name: '訂正理由' }), '休憩の記載漏れ');
    await userEvent.click(screen.getByRole('button', { name: '入力内容を確認' }));
    const preview = within(await body.findByRole('dialog'));
    await waitFor(() => expect(preview.getByText('直近承認版との差：1時間0分減少')).toBeVisible());
    await expect(preview.getByText('勤務：18:00:00 ～ 20:00:00')).toBeVisible();
    await expect(preview.getByText('休憩：18:30:00 ～ 19:30:00')).toBeVisible();
    await expect(preview.getByText('休憩区間の合計：1時間0分')).toBeVisible();
    await expect(preview.getByRole('button', { name: '未承認として提出' })).toBeDisabled();
    await userEvent.click(preview.getByRole('button', { name: '区間2の入力に戻る' }));
    await waitFor(() => expect(screen.getByLabelText(/2：休憩の開始/)).toHaveFocus());
    await expect(screen.getByRole('textbox', { name: '訂正理由' })).toHaveValue('休憩の記載漏れ');
    await expect(args.action).not.toHaveBeenCalled();
  },
};
