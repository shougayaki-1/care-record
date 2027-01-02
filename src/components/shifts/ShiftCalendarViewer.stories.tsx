import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { useState, type ComponentProps } from 'react';
import { expect, fn, userEvent, waitFor, within } from 'storybook/test';
import { designTokens } from '@/theme';
import { AppButton, AppDialog } from '@/components/ui';
import { convertToCalendarEvents } from '@/utils/shiftHelper';
import { ShiftCalendarViewer } from './ShiftCalendarViewer';

const meta = {
  title: 'Shifts/CalendarViewer',
  component: ShiftCalendarViewer,
  args: {
    initialDate: '2027-01-01',
    initialView: 'listMonth',
    headerToolbar: { left: 'prev,next today', center: 'title', right: 'listMonth,dayGridMonth' },
    buttonText: { listMonth: 'リスト', dayGridMonth: '月間' },
    events: [{
      id: 'shift', title: '合成利用者 様', start: '2027-01-07T10:00:00', end: '2027-01-07T11:00:00',
      extendedProps: {
        staffNames: '合成職員',
        reportStatuses: [{ id: 'report', status: 'approved', is_primary: true }],
      },
    }],
    showEventAction: true, onEventClick: fn(),
  },
} satisfies Meta<typeof ShiftCalendarViewer>;
export default meta;
type Story = StoryObj<typeof meta>;

export const List: Story = {
  render: args => <div data-testid="schedule" style={{ width: 358 }}><ShiftCalendarViewer {...args} /></div>,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const schedule = canvas.getByTestId('schedule');
    const button = await canvas.findByRole('button', { name: '合成利用者 様' });
    await expect(schedule.scrollWidth).toBeLessThanOrEqual(schedule.clientWidth);
    const previous = canvas.getByRole('button', { name: '前月' });
    const next = canvas.getByRole('button', { name: '翌月' });
    await expect(previous.querySelector('.fc-icon-chevron-left')).toBeTruthy();
    await expect(next.querySelector('.fc-icon-chevron-right')).toBeTruthy();
    const calendarButtons = schedule.querySelectorAll<HTMLButtonElement>('.fc-button');
    for (const control of calendarButtons) {
      await expect(control).toHaveStyle({ borderRadius: designTokens.radius.capsule });
      await expect(control.getBoundingClientRect().height).toBeGreaterThanOrEqual(designTokens.desktop.button);
    }
    await expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await expect(canvas.getByText(/担当.*合成職員/)).toBeVisible();
    await expect(canvas.getByText('主記録 承認済み')).toBeVisible();
    button.focus();
    await userEvent.keyboard('{Enter}');
    await expect(args.onEventClick).toHaveBeenCalledOnce();
    await expect(args.onEventClick).toHaveBeenCalledWith(expect.objectContaining({ event: expect.objectContaining({ id: 'shift' }) }));
  },
};

function NarrowCalendar(args: ComponentProps<typeof ShiftCalendarViewer>) {
  const [open, setOpen] = useState(false);
  return (
    <div data-testid="schedule" style={{ width: 296 }}>
      <ShiftCalendarViewer {...args} onEventClick={info => { args.onEventClick?.(info); setOpen(true); }} />
      <AppDialog open={open} onClose={() => setOpen(false)} title="シフトの詳細" disableEscapeKeyDown
        actions={<AppButton onClick={() => setOpen(false)}>閉じる</AppButton>}>
        合成利用者 様
      </AppDialog>
    </div>
  );
}

export const NarrowMonth: Story = {
  args: {
    initialDate: '2027-01-07',
    initialView: 'dayGridMonth',
    headerToolbar: { left: 'prev,next today', center: 'title', right: 'dayGridMonth,timeGridWeek,listMonth' },
    buttonText: { listMonth: 'リスト', dayGridMonth: '月間', timeGridWeek: '週間' },
  },
  render: args => <NarrowCalendar {...args} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const screen = within(document.body);
    const schedule = canvas.getByTestId('schedule');
    const event = await canvas.findByRole('button', { name: /合成利用者 様/ });
    await expect(schedule.scrollWidth).toBeLessThanOrEqual(schedule.clientWidth);
    await expect(event.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
    await expect(event.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await expect(event).toHaveStyle({ borderRadius: '8px' });
    const cell = event.closest('td');
    if (!cell) throw new Error('勤務予定の日付セルが見つかりません');
    await expect(cell).toHaveStyle({ borderRadius: '0px' });
    canvas.getByRole('button', { name: 'リスト' }).focus();
    await userEvent.tab();
    await expect(event).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(args.onEventClick).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'シフトの詳細' })).toBeVisible());
    await userEvent.tab();
    await expect(screen.getByRole('button', { name: '閉じる' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await expect(event).toHaveFocus();
    await userEvent.click(canvas.getByRole('button', { name: '週間' }));
    const weekly = await canvas.findByRole('button', { name: /合成利用者 様/ });
    await expect(canvas.getByRole('button', { name: '前週' })).toBeVisible();
    await expect(canvas.getByRole('button', { name: '翌週' })).toBeVisible();
    await expect(schedule.scrollWidth).toBeLessThanOrEqual(schedule.clientWidth);
    await expect(weekly.getBoundingClientRect().width).toBeGreaterThanOrEqual(44);
    await expect(weekly.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await expect(weekly).toHaveStyle({ borderRadius: '8px' });
  },
};

export const Cancelled: Story = {
  args: {
    initialView: 'dayGridMonth',
    events: convertToCalendarEvents([{
      id: 'cancelled', organization_id: 'office', client_id: 'client', title: '合成利用者',
      start_at: '2027-01-07T10:00:00', end_at: '2027-01-07T11:00:00',
      clients: { id: 'client', name: '合成利用者' },
      shift_staffs: [{ staff_id: 'staff', staffs: { name: '合成職員' } }],
      status: 'cancelled', cancel_reason: '予定変更',
    }]),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('【休】合成利用者 様')).toBeVisible();
    await expect(canvas.getByRole('button', { name: /【休】合成利用者 様/ })).toHaveAttribute('tabindex', '0');
    await expect(canvas.getByText('合成職員')).toBeVisible();
  },
};
