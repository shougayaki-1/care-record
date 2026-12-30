import type { ComponentProps } from 'react';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { ReopenAttendanceForm } from './MonthRevisionForms';

type Confirm = ComponentProps<typeof ReopenAttendanceForm>['confirm'];

const meta = {
  title: 'Attendance V2/勤怠の締め解除',
  component: ReopenAttendanceForm,
  args: {
    children: <p>合成職員の訂正日の実働の差：1時間0分減少</p>,
    href: '/app/attendance-v2/admin/closing/revisions?month=2028-02',
    confirm: fn<Confirm>(async () => 'unknown'),
  },
} satisfies Meta<typeof ReopenAttendanceForm>;
export default meta;
type Story = StoryObj<typeof meta>;

export const LostResponse: Story = {
  name: '解除理由を修正して本人確認・結果不明なら再照会',
  play: async ({ canvasElement, args }) => {
    const screen = within(canvasElement);
    const reason = screen.getByRole('textbox', { name: /締めを解除する理由/ });
    const submit = screen.getByRole('button', { name: '本人確認して勤怠の締めを解除' });
    await userEvent.type(reason, '合成の時刻訂正{enter}続き');
    await expect(submit).toBeDisabled();
    await userEvent.clear(reason);
    await userEvent.type(reason, '合成の時刻訂正');
    await userEvent.type(screen.getByLabelText(/現在のパスワード/), 'synthetic');
    await userEvent.click(submit);
    await expect(await screen.findByRole('link', { name: '現在の状態を確認' })).toHaveAttribute('href', args.href);
    await expect(screen.getByRole('status')).toHaveTextContent('再送せず');
    await expect(screen.queryByText(/合成職員/)).toBeNull();
    await expect(args.confirm).toHaveBeenCalledTimes(1);
  },
};

export const Recovery: Story = {
  name: '提供記録の変更後に再確認',
  args: { recovery: true, confirm: fn<Confirm>(async () => 'recovered') },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await userEvent.type(screen.getByRole('textbox', { name: /再確認の理由/ }), '合成の変更日を照合');
    await userEvent.type(screen.getByLabelText(/現在のパスワード/), 'synthetic');
    await userEvent.click(screen.getByRole('button', { name: '本人確認して全変更を再確認' }));
    await expect(await screen.findByText(/まだ締めていません/)).toBeVisible();
  },
};
