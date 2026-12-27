import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fireEvent, userEvent, within } from 'storybook/test';
import { VisitComparisonDate } from './VisitComparisonDate';

const meta = {
  title: 'Attendance V2/Visit comparison date',
  component: VisitComparisonDate,
  args: {
    month: { month: '2028-02', label: '2028年2月', previousMonth: '2028-01', nextMonth: '2028-03',
      period: { startDate: '2028-02-01', endDate: '2028-02-29' } },
    action: '/app/attendance-v2/visit-gap-comparison', selectedDate: '2028-02-29', today: '2028-03-01',
    children: <p>2月29日の照合結果</p>,
  },
} satisfies Meta<typeof VisitComparisonDate>;
export default meta;

export const LeapDay: StoryObj<typeof meta> = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole('link', { name: '翌日の記録を照合' })).not.toBeInTheDocument();
    await expect(canvas.getByRole('link', { name: '前日の記録を照合' })).toHaveAttribute('href',
      '/app/attendance-v2/visit-gap-comparison?month=2028-02&date=2028-02-28');
    const field = canvas.getByLabelText(/^勤務日（日本時間）/);
    await fireEvent.change(field, { target: { value: '2028-02-20' } });
    await expect(canvas.queryByText('2月29日の照合結果')).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole('button', { name: '2028-02-29 の表示に戻す' }));
    await expect(field).toHaveValue('2028-02-29');
    await expect(canvas.getByText('2月29日の照合結果')).toBeVisible();
  },
};
