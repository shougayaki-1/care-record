import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, fn, userEvent, within } from 'storybook/test';
import { GoogleIntegrationSettings } from './GoogleIntegrationSettings';

const meta = {
  title: 'Settings/GoogleIntegration', component: GoogleIntegrationSettings,
  args: {
    orgName: '合成事業所', googleFolderId: null, googleCalendarId: null, googleConnectionState: 'healthy', driveUrl: 'https://example.invalid',
    canManageIntegrations: true, canRepairCalendarSync: true, connecting: false, connectingCal: false, repairingCal: false, resyncingCal: false,
    syncStatus: null, syncProgress: null, handleConnectDrive: fn(), handleDisconnectDrive: fn(), handleConnectCalendar: fn(),
    handleDisconnectCalendar: fn(), handleRepairCalendar: fn(), handleForceResyncCalendar: fn(),
  },
} satisfies Meta<typeof GoogleIntegrationSettings>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Unconnected: Story = { play: async ({ canvasElement, args }) => {
  const canvas = within(canvasElement);
  const connect = canvas.getByRole('button', { name: 'シフト用カレンダーを作成・連携する' });
  await expect(connect).toHaveClass('MuiButton-colorPrimary');
  await userEvent.click(connect);
  await expect(args.handleConnectCalendar).toHaveBeenCalledOnce();
} };

export const Connected: Story = { args: { googleFolderId: 'synthetic-folder', googleCalendarId: 'synthetic-calendar', syncStatus: { total: 2, unsynced: 0 } }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await expect(canvas.getByText('すべての予定（2 件）がGoogleカレンダーと同期済みです。')).toBeVisible();
  await userEvent.click(canvas.getByText('カレンダーの詳細・その他の操作'));
  await expect(canvas.getByRole('button', { name: 'Googleを再認証' })).toHaveClass('MuiButton-colorSecondary');
} };

export const Attention: Story = { args: { googleCalendarId: 'synthetic-calendar', googleConnectionState: 'reauth_required', syncStatus: { total: 2, unsynced: 1 } }, play: async ({ canvasElement }) => {
  const canvas = within(canvasElement);
  await expect(canvas.getByText(/未同期の予定が/)).toBeVisible();
  await expect(canvas.getByRole('button', { name: /未同期を同期/ })).toBeEnabled();
  await expect(canvas.getByRole('button', { name: /未同期を同期/ })).toHaveClass('MuiButton-colorPrimary');
} };

export const KeyboardConnection: Story = { play: async ({ canvasElement, args }) => {
  const canvas = within(canvasElement);
  const document = canvasElement.ownerDocument;
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  const drive = canvas.getByRole('button', { name: '連携フォルダを作成する' });
  const calendar = canvas.getByRole('button', { name: 'シフト用カレンダーを作成・連携する' });
  await userEvent.tab();
  await expect(drive).toHaveFocus();
  await userEvent.keyboard(' ');
  await expect(args.handleConnectDrive).toHaveBeenCalledOnce();
  await userEvent.tab();
  await expect(calendar).toHaveFocus();
  await userEvent.keyboard('{Enter}');
  await expect(args.handleConnectCalendar).toHaveBeenCalledOnce();
} };

export const UpdatingExportFolder: Story = {
  args: { googleFolderId: 'synthetic-folder', connecting: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByText('保存先の詳細・その他の操作'));
    await expect(canvas.getByRole('button', { name: '連携を解除' })).toBeDisabled();
    await expect(canvas.getByRole('button', { name: 'フォルダを再作成/修復' })).toBeDisabled();
  },
};

export const ReadOnly: Story = {
  args: { canManageIntegrations: false, canRepairCalendarSync: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByRole('heading', { level: 2 })).toHaveLength(2);
    await expect(canvas.getAllByText(/連携設定権限を持つ/)).toHaveLength(2);
    await expect(canvas.queryByRole('button')).not.toBeInTheDocument();
  },
};
