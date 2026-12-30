import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, within } from 'storybook/test';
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
    await expect(screen.getByText('承認待ちの提出時間：1時間0分（1日）')).toBeVisible();
    await expect(screen.getByText('時間の承認率：算出できません')).toBeVisible();
    const dates = within(screen.getByRole('navigation', { name: '差戻しの勤務日' }));
    await expect(dates.getByRole('link')).toHaveAttribute('href', '/app/attendance-v2/me/actuals?month=2028-02&date=2028-02-29#verified-actuals-selected-title');
    const adjacent = within(screen.getByRole('navigation', { name: '前後の日の内訳' }));
    await expect(adjacent.getByRole('link')).toHaveAccessibleName('前日（2028-02-28）の内訳');
    await expect(screen.getByRole('link', { name: '差戻しを確認して訂正する' }))
      .toHaveAttribute('href', '/app/attendance-v2/me/manual/2028-02-29/revision');
  },
};

export const ApprovedShorterDay: Story = {
  name: '訂正承認後は新旧の日超過候補を分けて表示',
  args: {
    month,
    result: parseSelfVerifiedActuals({
      status: 'available', month: month.month, asOf: '2028-03-01', selectedDate, days: [
        ...result.days.slice(0, -1),
        { date: selectedDate, state: 'verified-work', seconds: 32400, previousApprovedSeconds: 36000 },
      ],
    }, { month: month.month, ...month.period, selectedDate })!,
    dailyComparison: {
      date: selectedDate, state: 'verified-work', limitSeconds: 28800, excessSeconds: 3600, previousExcessSeconds: 7200,
    },
  },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await expect(screen.getByRole('heading', { name: /承認済み実働の日超過候補\s+60分/ })).toBeVisible();
    await expect(screen.getByText(/過去の承認版の日超過候補\s+120分（加算しません）/)).toBeVisible();
    await expect(screen.getByText(/法定時間外労働や割増賃金は未確定/)).toBeVisible();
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

export const VisitSourceDays: Story = {
  name: '提供記録が出典の日から日別の照合へ',
  args: {
    month,
    result: parseSelfVerifiedActuals({
      status: 'available', month: month.month, asOf: selectedDate, selectedDate: null,
      days: Array.from({ length: 29 }, (_, i) => ({
        date: '2028-02-' + String(i + 1).padStart(2, '0'), state: 'unknown', reason: 'visit-only',
      })),
    }, { month: month.month, ...month.period, selectedDate: null })!,
  },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await expect(screen.getByRole('link', { name: '訪問勤務を月別に照合する' }))
      .toHaveAttribute('href', '/app/attendance-v2/visit-gap-comparison/month?month=2028-02');
    const summary = screen.getByText('提供記録が出典の日（29日）から照合日を選ぶ');
    const navigation = screen.getByRole('navigation', { name: '提供記録の照合日', hidden: true });
    await expect(navigation).not.toBeVisible();
    await userEvent.click(summary);
    await expect(navigation).toBeVisible();
    const dates = within(navigation);
    await expect(dates.getAllByRole('link')).toHaveLength(29);
    await expect(dates.getByRole('link', { name: '2028-02-29の提供記録を照合' }))
      .toHaveAttribute('href', '/app/attendance-v2/visit-gap-comparison?month=2028-02&date=2028-02-29');
    await expect(screen.queryByRole('link', { name: /訪問勤務申告/ })).not.toBeInTheDocument();
  },
};

export const EvidenceReview: Story = {
  name: '根拠の不一致と再確認が必要な日を区別',
  args: { month, result: parseSelfVerifiedActuals({
    status: 'available', month: month.month, asOf: selectedDate, selectedDate, days: [
      ...result.days.slice(0, 27),
      { date: '2028-02-28', state: 'unknown', reason: 'evidence-conflict' },
      { date: selectedDate, state: 'unknown', reason: 'recheck-required', previousApprovedSeconds: 7200 },
    ],
  }, { month: month.month, ...month.period, selectedDate })! },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    const conflicts = within(screen.getByRole('navigation', { name: '勤務・非勤務の根拠が一致しない日' }));
    await expect(conflicts.getByRole('link')).toHaveAttribute('href', '/app/attendance-v2/me/actuals?month=2028-02&date=2028-02-28#verified-actuals-selected-title');
    const rechecks = within(screen.getByRole('navigation', { name: '実働の根拠の再確認が必要な日' }));
    await expect(rechecks.getByRole('link')).toHaveAttribute('aria-current', 'true');
    await expect(screen.queryByRole('link', { name: /訂正/ })).toBeNull();
  },
};

export const UnconfirmedBetweenRuns: Story = {
  name: '確認済みの勤務期間に挟まれた未確認日の内訳へ',
  args: { month, result: parseSelfVerifiedActuals({
    status: 'available', month: month.month, asOf: selectedDate, selectedDate: '2028-02-27',
    days: result.days.map((day, index) => index < 24 ? day : index === 26
      ? { date: day.date, state: 'remanded' }
      : { date: day.date, state: 'verified-work', seconds: 3600 }),
  }, { month: month.month, ...month.period, selectedDate: '2028-02-27' })! },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    const nav = within(screen.getByRole('navigation', { name: '連続勤務の前後の未確認日' }));
    await expect(nav.getByRole('link')).toHaveAttribute('href',
      '/app/attendance-v2/me/actuals?month=2028-02&date=2028-02-27#verified-actuals-selected-title');
    await expect(nav.getByRole('link')).toHaveAccessibleName(/差戻し/);
    await expect(screen.queryByRole('link', { name: /訂正する/ })).toBeNull();
  },
};

export const PreviousRemand: Story = {
  name: '承認待ちを飛ばして前の差戻し日へ',
  args: { month, result: { ...result, days: result.days.map(day =>
    day.date === '2028-02-27' ? { date: day.date, state: 'remanded' } : day) } },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await expect(screen.getByRole('link', { name: '前の差戻しの日（2028-02-27）の内訳' }))
      .toHaveAttribute('href', '/app/attendance-v2/me/actuals?month=2028-02&date=2028-02-27#verified-actuals-selected-title');
  },
};

export const PriorApprovalHistory: Story = {
  name: '過去の承認値と現行・未確認の差を一覧比較',
  args: {
    month,
    result: parseSelfVerifiedActuals({
      status: 'available', month: month.month, asOf: selectedDate, selectedDate: null,
      days: [
        ...result.days.slice(0, 26),
        { date: '2028-02-27', state: 'verified-work', seconds: 3600, previousApprovedSeconds: 7200 },
        { date: '2028-02-28', state: 'pending', seconds: 3601, previousApprovedSeconds: 3600 },
        { date: selectedDate, state: 'remanded', previousApprovedSeconds: 7200 },
      ],
    }, { month: month.month, ...month.period, selectedDate: null })!,
  },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await userEvent.click(screen.getByText('過去の承認値を確認できる日（3日）'));
    const list = within(screen.getByRole('navigation', { name: '過去の承認値がある日の内訳' }));
    await expect(list.getAllByRole('link')).toHaveLength(3);
    await expect(list.getByText('1時間0分減')).toBeVisible();
    await expect(list.getByText('0時間0分1秒増')).toBeVisible();
    await expect(list.getByText('現在の実働は未確認')).toBeVisible();
    await expect(list.getByText('未確認')).toBeVisible();
  },
};
