import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { ReopenAttendanceForm } from './MonthRevisionForms';

const meta = {
  title: 'Attendance V2/勤怠の締め解除',
  component: ReopenAttendanceForm,
  args: {
    children: <p>合成職員の訂正日の実働の差：1時間0分減少</p>,
    href: '/app/attendance-v2/admin/closing/revisions?month=2028-02',
    confirm: fn(async () => 'unknown' as const),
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
