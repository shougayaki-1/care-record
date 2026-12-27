import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, within } from 'storybook/test';
import { SelfVerifiedActualsView } from './SelfVerifiedActualsView';
import { resolveSelfAttendanceMonth } from '../selfAttendanceMonth';
import { parseSelfVerifiedActuals } from '@/features/attendance-v2/self-actuals/selfVerifiedActuals';

const meta = {
  id: 'attendance-v2-self-actuals-review',
  title: 'Attendance V2/マイ勤怠の実働と訂正',
  component: SelfVerifiedActualsView,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof SelfVerifiedActualsView>;
export default meta;
type Story = StoryObj<typeof meta>;

const month = resolveSelfAttendanceMonth('2028-02', new Date('2028-02-29T00:00:00Z'))!;
const selectedDate = '2028-02-29';
const result = parseSelfVerifiedActuals({
  status: 'available', month: month.month, asOf: selectedDate, selectedDate, days: [
    ...Array.from({ length: 27 }, (_, i) => ({
      date: '2028-02-' + String(i + 1).padStart(2, '0'), state: 'confirmed-nonwork', seconds: 0,
    })),
    { date: '2028-02-28', state: 'pending', seconds: 3600 },
    { date: selectedDate, state: 'remanded', previousApprovedSeconds: 7200 },
  ],
}, { month: month.month, ...month.period, selectedDate })!;

export const RemandedDay: Story = {
  name: '差戻し日から同じ日の訂正へ',
  args: { month, result, correctionDate: selectedDate },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    const dates = within(screen.getByRole('navigation', { name: '差戻しの勤務日' }));
    await expect(dates.getByRole('link')).toHaveAttribute('href', '/app/attendance-v2/me/actuals?month=2028-02&date=2028-02-29');
    await expect(screen.getByRole('link', { name: '差戻しを確認して訂正する' }))
      .toHaveAttribute('href', '/app/attendance-v2/me/manual/2028-02-29/revision');
  },
};

export const WithoutCorrectionAccess: Story = {
  name: '訂正の許可を確認できない場合も実働を表示',
  args: { month, result },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await expect(screen.getByRole('heading', { name: /2028-02-29 の内訳/ })).toBeVisible();
    await expect(screen.queryByRole('link', { name: /訂正/ })).not.toBeInTheDocument();
  },
};
