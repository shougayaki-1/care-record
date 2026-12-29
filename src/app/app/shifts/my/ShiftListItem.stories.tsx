import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { ShiftListItem } from './ShiftListItem';

const meta = {
  title: 'Shifts/Personal/ShiftListItem',
  component: ShiftListItem,
  args: {
    shift: {
      id: 'shift', organization_id: 'org', client_id: 'client', title: null,
      clients: { id: 'client', name: '記録を開始する合成の長い利用者名' },
      shift_staffs: [], report: null, status: 'scheduled', cancel_reason: null,
      start_at: '2027-01-01T01:00Z', end_at: '2027-01-01T02:00Z',
    },
    href: '/app/record/client?shiftId=shift', onClick: fn(), onViewReports: fn(),
  },
} satisfies Meta<typeof ShiftListItem>;
export default meta;

export const Keyboard: StoryObj<typeof meta> = {
  render: args => <div data-testid="shifts">
    <ShiftListItem {...args} />
    <ShiftListItem {...args} shift={{ ...args.shift, status: 'cancelled' }} />
  </div>,
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const panel = canvas.getByTestId('shifts');
    const root = panel.ownerDocument.documentElement;
    const size = root.style.fontSize;
    try {
      for (const width of [320, 360, 1280]) {
        panel.style.width = width - 32 + 'px';
        for (const zoom of [100, 200]) {
          root.style.fontSize = zoom + '%';
          await expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth);
          const label = canvas.getByText('キャンセル');
          await expect(label.scrollWidth).toBeLessThanOrEqual(label.clientWidth);
        }
      }
      const link = canvas.getByRole('link');
      await userEvent.tab();
      await expect(link).toHaveFocus();
      await userEvent.keyboard('{Enter}');
      await expect(args.onClick).toHaveBeenCalledOnce();
      await userEvent.tab();
      await expect(canvas.getByRole('button', { name: '記録を確認' })).toHaveFocus();
      await expect(args.onViewReports).not.toHaveBeenCalled();
    } finally {
      root.style.fontSize = size;
      panel.style.width = '';
    }
  },
};
