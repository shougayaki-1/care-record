import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, within } from 'storybook/test';
import { resolveSelfAttendanceMonth } from '../../me/selfAttendanceMonth';
import { OwnVisitMonthView } from './OwnVisitMonthView';
import { parseVisitMonth } from './visitMonth';

const meta = {
  id: 'attendance-v2-own-visit-month',
  title: 'Attendance V2/訪問勤務の月別照合',
  component: OwnVisitMonthView,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof OwnVisitMonthView>;
export default meta;
type Story = StoryObj<typeof meta>;

const month = resolveSelfAttendanceMonth('2028-02', new Date('2028-02-29T15:00:00Z'))!;
const asOf = '2028-03-01';
const result = parseVisitMonth({
  status: 'ready', month: month.month, asOf,
  days: [
    { date: '2028-02-01', state: 'confirmed', workSeconds: 4501, visitSeconds: 3600, previousConfirmedSeconds: null },
    { date: '2028-02-02', state: 'pending', workSeconds: 3600, visitSeconds: 3000, previousConfirmedSeconds: 7200 },
    { date: '2028-02-03', state: 'returned', workSeconds: null, visitSeconds: 600, previousConfirmedSeconds: null },
    { date: '2028-02-04', state: 'nonwork', workSeconds: 0, visitSeconds: null, previousConfirmedSeconds: null },
    ...Array.from({ length: 25 }, (_, i) => ({ date: '2028-02-' + String(i + 5).padStart(2, '0'), state: 'unavailable' })),
  ],
}, month, asOf);

export const PendingCorrection: Story = {
  name: '独立確認待ちの訂正と以前の確認版',
  args: { month, result },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    const subtotal = within(screen.getByRole('region', { name: '訪問勤務の小計' }));
    await expect(subtotal.getByText(/確認済み実働\s*1時間15分1秒（2日）/)).toBeVisible();
    await expect(subtotal.getByText(/暫定値\s*2時間15分1秒（3日）/)).toBeVisible();
    await expect(subtotal.getByRole('heading', { name: '終了した29日の照合状況' })).toBeVisible();
    await expect(subtotal.getByText(/勤務あり 1日・時間差なし 0日・非勤務を確認 1日・照合できない日 27日/)).toBeVisible();
    await expect(subtotal.getByRole('button', { name: /架空例で見る/ })).toHaveAttribute('aria-expanded', 'false');
    await expect(subtotal.getByText(/提供時間帯以外の確認済み勤務\s*0時間15分1秒/)).toBeVisible();
    await expect(screen.getByText(/以前の確認版\s*2時間0分/)).toBeVisible();
    await expect(screen.getByText(/訂正による増減（暫定）\s*1時間0分減少/)).toBeVisible();
    await expect(screen.getByRole('link', { name: '2028-02-03の訪問勤務の内容を確認' }))
      .toHaveAttribute('href', '/app/attendance-v2/me/visit-duty?date=2028-02-03');
    await expect(screen.queryByRole('link', { name: /2028-02-05/ })).not.toBeInTheDocument();
    await userEvent.click(subtotal.getByRole('button', { name: /架空例で見る/ }));
    await userEvent.click(subtotal.getByRole('radio', { name: '予定の消費量が未確認' }));
    await expect(subtotal.getByRole('status')).toHaveTextContent('月末予測は表示しません');
    await userEvent.click(subtotal.getByRole('radio', { name: '提供実績を訂正' }));
    await expect(subtotal.getByRole('status')).toHaveTextContent('訂正前の負担理由は引き継ぎません');
    await userEvent.click(subtotal.getByRole('button', { name: '架空例を閉じる' }));
  },
};

export const Unavailable: Story = {
  name: '照合できない月を未確認のまま再取得',
  args: { month, result: null },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await expect(screen.getByRole('alert')).toHaveTextContent('未確認');
    await expect(screen.queryByText(/0時間0分/)).not.toBeInTheDocument();
    await expect(screen.getByRole('link', { name: '申告と確認結果を読み直す' }))
      .toHaveAttribute('href', '/app/attendance-v2/visit-gap-comparison/month?month=2028-02');
  },
};
