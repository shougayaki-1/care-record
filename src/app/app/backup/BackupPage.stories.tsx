import type { Meta, StoryObj } from '@storybook/nextjs-vite';
import { expect, mocked, userEvent, within } from 'storybook/test';
import { getBackupRecords, getLastBackupRun, listDailyBackups } from '@/app/actions/backup';
import { useWorkspace } from '@/context/WorkspaceContext';
import { FULL_PERMISSIONS } from '@/utils/permissions';
import { ToastProvider } from '@/components/ui/ToastProvider';
import BackupPage from './page';

const meta = {
  title: 'Pages/Backup', component: BackupPage,
  parameters: { layout: 'fullscreen' },
  decorators: [(Story) => <ToastProvider><Story /></ToastProvider>],
  beforeEach: () => {
    const org = { id: 'fixture-org', name: 'テスト事業所', role: 'owner' as const, effectivePermissions: FULL_PERMISSIONS };
    mocked(useWorkspace).mockReturnValue({ currentOrg: org, orgList: [org], loading: false, status: 'ready', errorMessage: null, userId: 'fixture-user', switchOrg: () => {}, refreshWorkspace: async () => {} });
    mocked(listDailyBackups).mockResolvedValue({ ok: true, data: { configured: true, files: [] } });
    mocked(getBackupRecords).mockResolvedValue({ ok: true, data: [] });
    mocked(getLastBackupRun).mockResolvedValue({ ok: true, data: null });
  },
} satisfies Meta<typeof BackupPage>;
export default meta;
type Story = StoryObj<typeof meta>;
const NO_EXECUTION_MESSAGE = '自動バックアップの実行記録を確認できません。運用担当者に確認してください。';

export const NoExecution: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const alert = await canvas.findByRole('alert');
    await expect(alert).toHaveTextContent(NO_EXECUTION_MESSAGE);
    await expect(canvas.queryByRole('button', { name: '再試行' })).not.toBeInTheDocument();
    const details = within(alert).getByText('運用担当者向けの詳細').closest('details')!;
    await expect(details).not.toHaveAttribute('open');
    await userEvent.click(within(details).getByText('運用担当者向けの詳細'));
    await expect(details).toHaveAttribute('open');
    await expect(within(details).getByText(/cronの実行状況/)).toBeVisible();
  },
};
export const ExecutionReadFailure: Story = {
  beforeEach: () => {
    mocked(getLastBackupRun).mockResolvedValue({ ok: false, error: { code: 'UNEXPECTED_ERROR', message: '最終実行情報を取得できませんでした' } });
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole('alert')).toHaveTextContent('最終実行情報を取得できませんでした');
    await expect(canvas.queryByText(NO_EXECUTION_MESSAGE)).not.toBeInTheDocument();
    mocked(getLastBackupRun).mockResolvedValue({ ok: true, data: null });
    await userEvent.click(canvas.getByRole('button', { name: '再試行' }));
    await expect(await canvas.findByText(NO_EXECUTION_MESSAGE)).toBeVisible();
    await expect(canvas.queryByText('最終実行情報を取得できませんでした')).not.toBeInTheDocument();
    await expect(canvas.queryByRole('button', { name: '再試行' })).not.toBeInTheDocument();
  },
};
export const OldExecution: Story = {
  beforeEach: () => {
    mocked(getLastBackupRun).mockResolvedValue({ ok: true, data: { createdAt: '2020-01-01T00:00:00Z', outcome: 'success', details: null } });
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByRole('alert')).toHaveTextContent('最終実行から30時間以上経過しています');
    await expect(canvas.queryByText(NO_EXECUTION_MESSAGE)).not.toBeInTheDocument();
  },
};
export const ListReadFailure: Story = {
  beforeEach: () => {
    mocked(listDailyBackups).mockResolvedValue({ ok: false, error: { code: 'UNEXPECTED_ERROR', message: 'バックアップ一覧を取得できませんでした' } });
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('バックアップ一覧を取得できませんでした')).toBeVisible();
    mocked(listDailyBackups).mockResolvedValue({ ok: true, data: { configured: true, files: [] } });
    await userEvent.click(canvas.getByRole('button', { name: '再試行' }));
    await expect(await canvas.findByText('バックアップがありません')).toBeVisible();
  },
};

export const WorkAreaWidths: Story = {
  render: () => <div data-testid="backup-work-area" style={{ width: 900 }}><BackupPage /></div>,
  beforeEach: () => {
    mocked(listDailyBackups).mockResolvedValue({ ok: true, data: { configured: true,
      files: [{ path: 'fixture-path', date: '2026-12-01', label: '架空世代', size: 1, updated: '' }] } });
    mocked(getBackupRecords).mockResolvedValue({ ok: true, data: [{
      id: 'fixture-record', clientName: '合成利用者', helperName: '合成担当者',
      startAt: '2026-12-01T00:00:00Z', endAt: '2026-12-01T01:00:00Z',
      status: 'draft', values: {}, createdAt: '', updatedAt: '',
    }] });
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText('合成利用者')).toBeVisible();
    const area = canvas.getByTestId('backup-work-area');
    const filters = canvas.getByRole('group', { name: '記録の検索・絞り込み' });
    const selector = canvas.getByRole('heading', { name: '保存済みバックアップ', level: 2 }).parentElement!;
    await expect(within(selector).getByText('選択中：架空世代')).toBeVisible();
    await expect(within(selector).queryByRole('combobox')).not.toBeInTheDocument();
    const root = document.documentElement;
    const previousSize = root.style.fontSize;
    try {
      for (const width of [320, 580, 654, 900, 1280, 1600]) {
        area.style.width = width + 'px';
        const bounds = filters.getBoundingClientRect();
        const selectionBounds = selector.getBoundingClientRect();
        for (const field of Array.from(filters.children)) {
          const rect = field.getBoundingClientRect();
          await expect(rect.right).toBeLessThanOrEqual(bounds.right + 1);
          await expect(rect.left).toBeGreaterThanOrEqual(bounds.left - 1);
        }
        if (width <= 900) await expect(bounds.top).toBeGreaterThanOrEqual(selectionBounds.bottom);
        if (width >= 1280) await expect(bounds.left).toBeGreaterThanOrEqual(selectionBounds.right);
        if (width === 1600) await expect(bounds.width).toBeGreaterThan(1120);
      }
      root.style.fontSize = '200%';
      area.style.width = '654px';
      const bounds = filters.getBoundingClientRect();
      for (const field of Array.from(filters.children)) {
        await expect(field.getBoundingClientRect().right).toBeLessThanOrEqual(bounds.right + 1);
      }
    } finally {
      root.style.fontSize = previousSize;
      area.style.width = '900px';
    }
  },
};
