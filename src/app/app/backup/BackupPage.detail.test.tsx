// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from 'storybook/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getBackupRecords, getLastBackupRun, listDailyBackups, type BackupRecord } from '@/app/actions/backup';
import { useWorkspace } from '@/context/WorkspaceContext';
import { FULL_PERMISSIONS } from '@/utils/permissions';
import { ToastProvider } from '@/components/ui/ToastProvider';
import BackupPage from './page';
import * as backupData from './useBackupData';

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: vi.fn() }));
vi.mock('@/app/actions/backup', () => ({
  getBackupRecords: vi.fn(), getLastBackupRun: vi.fn(), listDailyBackups: vi.fn(), triggerDailyBackup: vi.fn(),
}));

const row = (label: string): BackupRecord => ({
  id: 'fixture-same-row-id', clientName: label, helperName: '架空担当',
  startAt: '2026-12-01T00:00:00Z', endAt: '2026-12-01T01:00:00Z', status: 'draft',
  values: { 申し送り: label + 'の詳細' }, createdAt: '', updatedAt: '',
});
const ok = <T,>(data: T) => ({ ok: true as const, data });

function workspace(org: string, permitted = true) {
  const currentOrg = { id: org, name: '架空事業所', role: 'owner' as const,
    effectivePermissions: { ...FULL_PERMISSIONS, management: { ...FULL_PERMISSIONS.management, backupStatus: permitted } } };
  vi.mocked(useWorkspace).mockReturnValue({ currentOrg, orgList: [currentOrg], loading: false, status: 'ready',
    errorMessage: null, userId: 'fixture-person', switchOrg: () => {}, refreshWorkspace: async () => {} });
}

function setWidth(width: number) {
  vi.stubGlobal('matchMedia', (media: string) => {
    const upper = /max-width:\s*([\d.]+)px/u.exec(media);
    const lower = /min-width:\s*([\d.]+)px/u.exec(media);
    return { media, matches: (!upper || width <= Number(upper[1])) && (!lower || width >= Number(lower[1])),
      addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, onchange: null, dispatchEvent: () => true };
  });
}

function page() {
  return <ToastProvider><BackupPage /></ToastProvider>;
}

async function tabToAndOpen(clientName: string) {
  await screen.findByText(clientName, {}, { timeout: 10_000 });
  const button = screen.getByRole('button', { name: name => name.startsWith(`詳細を表示: ${clientName}（`) });
  const user = userEvent.setup();
  for (let attempt = 0; attempt < 14 && document.activeElement !== button; attempt += 1) {
    await user.tab();
  }
  expect(document.activeElement).toBe(button);
  await user.keyboard('{Enter}');
  const dialog = await screen.findByRole('dialog');
  return { user, button, dialog };
}

beforeEach(() => {
  vi.resetAllMocks();
  workspace('fixture-office-A');
  vi.mocked(listDailyBackups).mockResolvedValue(ok({ configured: true,
    files: [{ path: 'fixture-path', date: '2026-12-01', label: '架空世代', size: 1, updated: '' }] }));
  vi.mocked(getLastBackupRun).mockResolvedValue(ok(null));
  vi.mocked(getBackupRecords).mockImplementation(async org => ok([row(org.endsWith('A') ? '架空記録甲' : '架空記録乙')]));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('backup keyboard detail', () => {
  it.each([320, 390, 768, 1280])('opens by Tab and Enter at width %i and restores focus after Escape', async width => {
    setWidth(width);
    render(page());
    const { user, button, dialog } = await tabToAndOpen('架空記録甲');
    expect(within(dialog).getByText('架空記録甲の詳細')).not.toBeNull();
    expect(button.closest('[role=listitem]') !== null).toBe(width < 600);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 5_000 });
    await waitFor(() => expect(document.activeElement).toBe(button));
  }, 30_000);

  it('does not restore a former-office detail trigger after a reload with the same row ID', async () => {
    setWidth(390);
    const { rerender } = render(page());
    const { button, dialog } = await tabToAndOpen('架空記録甲');
    expect(within(dialog).getByText('架空記録甲の詳細')).not.toBeNull();
    workspace('fixture-office-B');
    rerender(page());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 5_000 });
    await screen.findByText('架空記録乙', {}, { timeout: 10_000 });
    expect(screen.queryByRole('button', { name: /詳細を表示: 架空記録甲/u })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'キーワード検索' })));
    expect(screen.queryByText('架空記録甲の詳細')).toBeNull();
    expect(document.activeElement).not.toBe(button);
  }, 30_000);

  it('does not refocus a reused button from a replacement snapshot of the same backup', async () => {
    setWidth(390);
    const original = backupData.useBackupData;
    const fixture: { replacement?: BackupRecord[] } = {};
    vi.spyOn(backupData, 'useBackupData').mockImplementation(organizationId => {
      const state = original(organizationId);
      // Model a new response committed without a visible loading frame.
      // The hook's generation guard clears the selected detail in that render.
      return fixture.replacement ? { ...state, records: fixture.replacement, selectedRecord: null } : state;
    });
    const { rerender } = render(page());
    const { button, dialog } = await tabToAndOpen('架空記録甲');
    expect(within(dialog).getByText('架空記録甲の詳細')).not.toBeNull();
    fixture.replacement = [row('架空記録乙')];
    rerender(page());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 5_000 });
    expect(screen.getByRole('button', { name: /詳細を表示: 架空記録乙/u })).toBe(button);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'キーワード検索' })));
    expect(screen.queryByText('架空記録甲の詳細')).toBeNull();
  }, 30_000);

  it('hides a previously opened detail immediately if permission is removed', async () => {
    setWidth(320);
    const { rerender } = render(page());
    const { button } = await tabToAndOpen('架空記録甲');
    workspace('fixture-office-A', false);
    rerender(page());
    expect(screen.queryByText('架空記録甲の詳細')).toBeNull();
    expect(router.push).toHaveBeenCalledWith('/app');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 5_000 });
    expect(document.activeElement).not.toBe(button);
  }, 30_000);
});
