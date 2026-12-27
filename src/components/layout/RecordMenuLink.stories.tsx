import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { ListItemButton } from '@/components/ui/mui';
import { createRecordMenuGuard, RecordMenuGuardContext, type RecordMenuTarget } from '@/context/RecordMenuGuard';
import RecordMenuLink from './RecordMenuLink';

const meta = {
  title: 'Application/記録入力中のメニュー移動',
  component: RecordMenuLink,
  parameters: { nextjs: { appDirectory: true } },
  args: { href: '/app/reports?status=unapproved', onClick: fn() },
} satisfies Meta<typeof RecordMenuLink>;
export default meta;
type Story = StoryObj<typeof meta>;

const checkPath = fn((path: RecordMenuTarget) => path === '/app/reports?status=unapproved');

export const PendingEdit: Story = {
  name: '未保存ならキーボードによる一覧移動を保留',
  render: args => {
    const menu = createRecordMenuGuard();
    menu.register(checkPath);
    return <RecordMenuGuardContext.Provider value={menu}>
      <ListItemButton component={RecordMenuLink} href={args.href} onClick={args.onClick}>未承認・差戻し</ListItemButton>
    </RecordMenuGuardContext.Provider>;
  },
  play: async ({ canvasElement, args }) => {
    const link = within(canvasElement).getByRole('link', { name: '未承認・差戻し' });
    await expect(link).toHaveAttribute('href', '/app/reports?status=unapproved');
    const intercepted: boolean[] = [];
    const observe = (event: Event) => {
      intercepted.push(event.defaultPrevented);
      // Prevent an actual new tab after inspecting capture-phase behavior.
      if ((event as MouseEvent).ctrlKey) event.preventDefault();
    };
    link.addEventListener('click', observe);
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    await expect(checkPath).not.toHaveBeenCalled();
    link.focus();
    await userEvent.keyboard('{Enter}');
    link.removeEventListener('click', observe);
    await expect(intercepted).toEqual([false, true]);
    await expect(checkPath).toHaveBeenCalledTimes(1);
    await expect(checkPath).toHaveBeenCalledWith(args.href);
    await expect(args.onClick).toHaveBeenCalledWith(expect.objectContaining({ defaultPrevented: true }));
  },
};
