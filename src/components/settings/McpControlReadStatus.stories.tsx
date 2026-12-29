import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { McpControlReadStatus } from './McpControlReadStatus';

const meta = {
  title: 'Settings/McpControlReadStatus',
  component: McpControlReadStatus,
  parameters: { layout: 'fullscreen' },
  args: { feature: 'AIシフト取消・論理削除', loading: false, retryLoad: fn() },
} satisfies Meta<typeof McpControlReadStatus>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Loading: Story = { args: { loading: true } };

export const Retry: Story = {
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const retry = canvas.getByRole('button', { name: 'AIシフト取消・論理削除の設定取得を再試行' });
    for (const width of [360, 1280]) {
      canvasElement.style.width = `${width}px`;
      try {
        const alert = canvas.getByRole('alert');
        await expect(alert.scrollWidth).toBeLessThanOrEqual(alert.clientWidth);
        await expect(retry.getBoundingClientRect().right).toBeLessThanOrEqual(alert.getBoundingClientRect().right);
      } finally {
        canvasElement.style.removeProperty('width');
      }
    }
    await userEvent.tab();
    await expect(retry).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(args.retryLoad).toHaveBeenCalledOnce();
  },
};
