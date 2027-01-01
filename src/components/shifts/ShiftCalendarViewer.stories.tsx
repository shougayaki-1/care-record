import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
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
    await expect(button.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    await expect(canvas.getByText(/担当.*合成職員/)).toBeVisible();
    await expect(canvas.getByText('主記録 承認済')).toBeVisible();
    button.focus();
    await userEvent.keyboard('{Enter}');
    await expect(args.onEventClick).toHaveBeenCalledOnce();
    await expect(args.onEventClick).toHaveBeenCalledWith(expect.objectContaining({ event: expect.objectContaining({ id: 'shift' }) }));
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
    await expect(canvas.getByText('合成職員')).toBeVisible();
  },
};
