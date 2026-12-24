import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, userEvent, within } from 'storybook/test';
import { InitialSetupModeDecision } from './InitialSetupModeDecision';

const meta = {
  title: 'Attendance V2/初期設定専用モードの変更',
  component: InitialSetupModeDecision,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof InitialSetupModeDecision>;
export default meta;
type Story = StoryObj<typeof meta>;

const fixed = { organizationLabel: '合成の事業所', reviewExpiresAt: '2026-12-31T15:29:15.000Z' };

export const InitialSetupOnly: Story = {
  args: { decision: { ...fixed, action: 'start' }, confirmAction: async () => 'started' },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await expect(screen.getByRole('heading', { name: '初期設定だけを開始' })).toBeVisible();
    await expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/^現在のパスワード/), 'example');
    await userEvent.click(screen.getByRole('button', { name: '本人確認して初期設定だけを開始' }));
    await expect(await screen.findByRole('status')).toHaveTextContent('通常運用は開始していません');
    await expect(screen.queryByRole('button')).not.toBeInTheDocument();
  },
};

export const UnconfirmedFinish: Story = {
  args: { decision: { ...fixed, action: 'finish' }, confirmAction: async () => 'unknown' },
  play: async ({ canvasElement }) => {
    const screen = within(canvasElement);
    await userEvent.type(screen.getByLabelText(/^現在のパスワード/), 'example');
    await userEvent.click(screen.getByRole('button', { name: '本人確認して初期設定を終了' }));
    await expect(await screen.findByRole('alert')).toHaveTextContent('同じ操作を再送せず');
    await expect(screen.queryByRole('button')).not.toBeInTheDocument();
  },
};
