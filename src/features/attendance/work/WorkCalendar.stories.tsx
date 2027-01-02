import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import type { WorkDay, WorkEvent } from './contract';
import { WorkCalendar } from './WorkCalendar';

const halfDay: WorkEvent = {
  id: '83800000-0000-4000-8000-000000000001', previous: null, kind: 'leave', state: 'confirmed',
  actor: null, at: '2027-01-01T00:00:00Z', reason: null, start: null, end: null, seconds: 14400,
  mine: true, active: true, unit: 'am', leaveId: '83800000-0000-4000-8000-000000000002', minutes: 240,
};

const days = Array.from({ length: 31 }, (_, i): WorkDay => {
  const date = i + 1;
  const planned = [4, 5, 7, 8, 20].includes(date);
  return {
    workDate: '2027-01-' + String(date).padStart(2, '0'),
    status: date === 5 || !planned ? 'held' : 'ready',
    reason: date === 5 ? 'pending' : !planned ? 'unconfirmed' : null,
    workedSeconds: date === 20 ? 0 : date === 5 ? 18000 : date === 8 ? 14400 : planned ? 25200 : null,
    plans: planned ? [[32400, 61200]] : [], fullLeave: date === 20, holiday: [1, 11, 12].includes(date),
    paidLeaveSeconds: date === 4 ? 3600 : 0,
    history: date === 8 ? [halfDay] : date === 5 ? [{ ...halfDay, state: 'pending' }] : [],
    pending: [], intervals: [], sources: [], lots: [],
  };
});

const meta = {
  title: 'Attendance/WorkCalendar', component: WorkCalendar,
  args: { days, start: '2027-01-01', end: '2027-02-01', view: 'calendar',
    focus: '2027-01-05', today: '2027-01-07', onDay: fn(), onView: fn() },
} satisfies Meta<typeof WorkCalendar>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Calendar: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    for (const [date, hours] of [['04', 7], ['08', 4]]) {
      const button = canvas.getByRole('button', { name: '勤務日 2027-01-' + date + ' 確認済み' });
      await expect(within(button).getByText('休暇')).toBeVisible();
      await expect(button).toHaveAccessibleDescription('予定 09:00〜17:00、実働 ' + hours + '時間、休暇');
    }
    const selected = canvas.getByRole('button', { name: '勤務日 2027-01-05 承認待ち' });
    await expect(selected).toHaveAttribute('aria-pressed', 'true');
    await expect(selected).toHaveAccessibleDescription('予定 09:00〜17:00、実働 5時間（反映済み）');
    selected.focus();
    await userEvent.keyboard('{ArrowRight}{ArrowRight}');
    const next = canvas.getByRole('button', { name: '勤務日 2027-01-07 確認済み' });
    await expect(next).toHaveFocus();
    await expect(next).toHaveAttribute('aria-current', 'date');
    await expect(args.onDay).not.toHaveBeenCalled();
    await userEvent.keyboard('{Enter}');
    await expect(args.onDay).toHaveBeenCalledWith('2027-01-07');
    await userEvent.click(canvas.getByRole('button', { name: '一覧' }));
    await expect(args.onView).toHaveBeenCalledWith('list');
  },
};

export const List: Story = {
  args: { view: 'list' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const [date, hours] of [['04', 7], ['08', 4]]) {
      const button = canvas.getByRole('button', { name: '勤務日 2027-01-' + date + ' 確認済み' });
      await expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(48);
      const row = button.closest<HTMLElement>('tr, [role="listitem"]')!;
      await expect(within(row).getByText(/休暇\s+確認済み/)).toBeVisible();
      await expect(button).toHaveAccessibleDescription('予定 09:00〜17:00、実働 ' + hours + '時間、休暇');
    }
    await expect(canvas.getByRole('button', { name: '勤務日 2027-01-05 承認待ち' })).toHaveAttribute('aria-pressed', 'true');
    await expect(canvas.getByRole('button', { name: '勤務日 2027-01-05 承認待ち' })).toHaveAccessibleDescription('予定 09:00〜17:00、実働 5時間（反映済み）');
    await expect(canvas.getByRole('button', { name: '勤務日 2027-01-20 休暇' })).toBeVisible();
  },
};

export const YearBoundary: Story = {
  args: {
    start: '2026-12-30', end: '2027-01-04', focus: '2026-12-31',
    days: [
      { ...days[0], workDate: '2026-12-30', status: 'excluded', reason: 'outside' },
      { ...days[6], workDate: '2026-12-31', plans: [[82800, 86400]], workedSeconds: 3600 },
      { ...days[6], workDate: '2027-01-01', plans: [], workedSeconds: 1800, holiday: true },
      { ...days[19], workDate: '2027-01-02', plans: [] },
    ],
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText('確認済み実働（一部）').closest('dl')).toHaveTextContent('1時間30分');
    await expect(canvas.getByText('実働のある暦日').parentElement).toHaveTextContent('2日（一部）');
    await expect(canvas.getByRole('button', { name: '勤務日 2026-12-30 対象外' })).toBeDisabled();
    await expect(canvas.getByRole('button', { name: '勤務日 2026-12-31 確認済み' })).toHaveAccessibleDescription('予定 23:00〜24:00、実働 1時間');
    await expect(canvas.getByRole('button', { name: '勤務日 2027-01-01 確認済み' })).toHaveAccessibleDescription('予定 なし、実働 30分、休日');
    await expect(canvas.getByRole('button', { name: '勤務日 2027-01-02 休暇' })).toHaveAccessibleDescription('予定 なし、実働 0分');
    await expect(canvas.getByRole('button', { name: '勤務日 2027-01-03 未取得' })).toBeDisabled();
  },
};

export const Narrow: Story = {
  render: args => <div data-testid="month"><WorkCalendar {...args} /></div>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const panel = canvas.getByTestId('month');
    const root = panel.ownerDocument.documentElement;
    const initial = root.style.fontSize;
    try {
      for (const width of [288, 358, 700]) {
        panel.style.width = width + 'px';
        for (const size of [100, 200]) {
          root.style.fontSize = size + '%';
          await expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
          const button = canvas.getByRole('button', { name: '勤務日 2027-01-05 承認待ち' });
          await expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(48);
          await expect(button.offsetWidth).toBeGreaterThanOrEqual(44);
          await expect(button).toHaveStyle({ borderRadius: '0px' });
          if (width === 700 && size === 100) {
            const hint = button.querySelector<HTMLElement>('[aria-hidden="true"]')!;
            await expect(hint).toHaveStyle({ fontSize: '13px' });
          }
        }
      }
    } finally {
      root.style.fontSize = initial;
      panel.style.width = '';
    }
  },
};

export const DailyAttention: Story = {
  args: {
    today:'2027-01-02',focus:'2027-01-02',
    days:days.map((day,i)=>({
      ...day,status:'held',reason:i===1 || i===2 ? 'planned' : i===3 ? 'pending' : 'unconfirmed',
      workedSeconds:null,plannedSeconds:i===1 || i===2 ? 7200 : 0,nonwork:false,fullLeave:false,
      plans:i===1 || i===2 ? [[32400,39600]] : [],history:i===3 ? [{...halfDay,state:'pending'}] : [],
    })),
  },
  play: async ({canvasElement})=>{
    const canvas = within(canvasElement);
    await expect(canvas.getByText('要対応').parentElement).toHaveTextContent('2日');
    await expect(canvas.getByRole('button',{name:'勤務日 2027-01-01 未確認'})).toBeVisible();
    await expect(canvas.getByRole('button',{name:'勤務日 2027-01-02 今日・進行中'})).toBeVisible();
    await expect(canvas.getByRole('button',{name:'勤務日 2027-01-03 予定あり'})).toBeVisible();
    await expect(canvas.getByRole('button',{name:'勤務日 2027-01-04 承認待ち'})).toBeVisible();
    await expect(canvas.getByRole('button',{name:'勤務日 2027-01-05 予定なし'})).toBeVisible();
  },
};
