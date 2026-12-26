import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { ManualOwnEntryPanel, type SubmitManualOwnEntry } from './ManualOwnEntryPanel';

const meta = {
  title: 'Attendance V2/自分の勤務の初回手入力',
  component: ManualOwnEntryPanel,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof ManualOwnEntryPanel>;
export default meta;
type Story = StoryObj<typeof meta>;

const day = '2028-02-29';
const readbackHref = '/app/attendance-v2/me/manual/2028-02-29';
const submit = fn<SubmitManualOwnEntry>(async () => 'submitted');

function setTime(input: HTMLElement, value: string) {
  const element = input as HTMLInputElement;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

export const PendingSubmission: Story = {
  args: { workDate: day, readbackHref, state: 'ready', submitAction: submit },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await expect(screen.getByRole('heading', { name: '自分の勤務を手入力' })).toBeVisible();
    setTime(screen.getByLabelText(/^1：勤務の開始/), '09:00:01');
    setTime(screen.getByLabelText(/^1：勤務の終了/), '11:00:00');
    await userEvent.click(screen.getByRole('button', { name: '入力内容を確認' }));
    const dialog = within(canvasElement.ownerDocument.body).getByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: '未承認として提出' });
    await expect(confirm).toBeDisabled();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: '休憩はなく、この日の勤務をすべて入力しました' }));
    await userEvent.click(confirm);
    await expect(await screen.findByRole('status')).toHaveTextContent('未承認として提出しました');
    await expect(screen.queryByRole('button', { name: '入力内容を確認' })).not.toBeInTheDocument();
    // Focus is restored on the animation frame following dialog cleanup.
    await waitFor(() => expect(screen.getByRole('link', { name: '現在の提出状況を確認' })).toHaveFocus());
  },
};

export const NoWritableDay: Story = {
  args: { workDate: day, readbackHref, state: 'held' },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await expect(screen.getByText(/この日の入力は提出できません/)).toBeVisible();
    await expect(screen.queryByRole('button', { name: '入力内容を確認' })).not.toBeInTheDocument();
  },
};

export const InvalidIntervalNavigation: Story = {
  args: { workDate: day, readbackHref, state: 'ready', submitAction: submit },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    const first = screen.getByLabelText(/^1：勤務の開始/);
    await userEvent.click(screen.getByRole('button', { name: '入力内容を確認' }));
    await expect(first).toHaveFocus();
    await expect(first).toHaveAttribute('aria-invalid', 'true');
    await expect(first).toHaveAttribute('aria-describedby', screen.getByRole('alert').id);
    await userEvent.click(screen.getByRole('button', { name: '勤務区間を追加' }));
    await expect(screen.getByLabelText(/^2：勤務の開始/)).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'この区間を削除（2：勤務）' }));
    await expect(first).toHaveFocus();
  },
};
