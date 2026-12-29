import { useState } from 'react';
import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { HistoryCalendar } from './HistoryCalendar';

const meta = {
  title: 'Record/HistoryCalendar',
  component: HistoryCalendar,
  args: {
    day: '2027-01-02', onDay: fn(), onSelect: fn(),
    events: [
      { id: '1', kind: 'report', title: '合成の長い氏名を確認する利用者 様', startAt: '2027-01-01T00:10+09:00', status: 'approved', href: '/first' },
      { id: '2', kind: 'ai_submission', title: 'AI取込', startAt: '2027-01-01T09:00+09:00', status: 'pending' },
      { id: '3', kind: 'report', title: '三件目', startAt: '2027-01-01T11:00+09:00', status: 'remanded', href: '/third' },
    ],
  },
} satisfies Meta<typeof HistoryCalendar>;
export default meta;
export const SameDay: StoryObj<typeof meta> = {
  render: function Render(args) {
    const [day, setDay] = useState(args.day);
    return <div data-testid="calendar"><HistoryCalendar {...args} day={day} onDay={setDay} /></div>;
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const panel = canvas.getByTestId('calendar');
    const root = panel.ownerDocument.documentElement;
    const originalSize = root.style.fontSize;
    try {
      const first = canvas.getByRole('button', { name: '2027-01-01 3件' });
      first.focus();
      await userEvent.keyboard('{Enter}');
      await userEvent.tab();
      await expect(canvas.getByRole('button', { name: /承認済/ })).toHaveFocus();
      await userEvent.tab();
      const third = canvas.getByRole('button', { name: /差戻し/ });
      await expect(third).toHaveFocus();
      await userEvent.keyboard('{Enter}');
      await expect(args.onSelect).toHaveBeenCalledOnce();
      await expect(args.onSelect).toHaveBeenCalledWith(args.events[2]);
      for (const width of [320, 360, 1280]) {
        panel.style.width = (width - 48) + 'px';
        for (const zoom of [100, 200]) {
          root.style.fontSize = zoom + '%';
          await expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
          const status = canvas.getByText('送信済み・管理者確認待ち');
          await expect(status.scrollWidth).toBeLessThanOrEqual(status.clientWidth);
        }
      }
    } finally {
      root.style.fontSize = originalSize;
      panel.style.width = '';
    }
  },
};
