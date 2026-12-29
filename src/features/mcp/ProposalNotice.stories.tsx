import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { Stack } from '@/components/ui/mui';
import { ProposalNotice } from './ProposalNotice';

const meta = {
  title: 'MCP/提案の結果照会',
  component: ProposalNotice,
  args: { phase: 'unknown', onLookup: fn() },
  decorators: [Story => <Stack spacing={2}><Story /></Stack>],
} satisfies Meta<typeof ProposalNotice>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Unknown: Story = {
  play: async ({ canvasElement, args }) => {
    const button = within(canvasElement).getByRole('button', { name: '結果を確認' });
    await expect(button).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await expect(args.onLookup).toHaveBeenCalledTimes(1);
  },
};
export const Pending: Story = { args: { phase: 'pending' } };
export const Unavailable: Story = { args: { phase: 'unavailable' } };
export const Initial: Story = { args: { phase: 'initial' } };
