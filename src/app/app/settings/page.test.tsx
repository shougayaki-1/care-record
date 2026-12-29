// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import SettingsPage from './page';

const state = vi.hoisted(() => ({
    params: new URLSearchParams(),
    updateFolder: vi.fn(),
    router: { replace: vi.fn(), push: vi.fn() },
    currentOrg: {
        id: 'test-org',
        effectivePermissions: { shifts: { view: 'all', edit: 'none' }, management: { organization: true, reports: true, integrations: true } },
    },
}));
vi.mock('next/navigation', () => ({ useRouter: () => state.router, useSearchParams: () => state.params }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({ currentOrg: state.currentOrg, loading: false }) }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => vi.fn() }));
vi.mock('@/hooks/useReauth', () => ({ useReauth: () => ({}) }));
vi.mock('@/hooks/useSettingsCalendarSync', () => ({ useSettingsCalendarSync: () => ({ clearSyncStatus: vi.fn() }) }));
vi.mock('@/components/settings/LaborPremiumSettings', () => ({ default: () => null }));
vi.mock('@/components/settings/ServiceTypeSettings', () => ({ default: () => null }));
vi.mock('@/components/settings/StaffRoleSettings', () => ({ default: () => null }));
vi.mock('@/components/settings/McpImportSettings', () => ({ McpImportSettings: () => null }));
vi.mock('@/components/settings/McpRecordReadSettings', () => ({ McpRecordReadSettings: () => null }));
vi.mock('@/components/settings/McpPersonSearchSettings', () => ({ McpPersonSearchSettings: () => null }));
vi.mock('@/components/settings/McpShiftReadSettings', () => ({ McpShiftReadSettings: () => null }));
vi.mock('@/components/settings/McpShiftCreateSettings', () => ({ McpShiftCreateSettings: () => null }));
vi.mock('@/components/settings/McpKpiSettings', () => ({ McpKpiSettings: () => null }));
vi.mock('@/components/settings/McpShiftCancelSettings', () => ({ McpShiftCancelSettings: () => null }));
vi.mock('@/components/settings/McpShiftUpdateSettings', () => ({ McpShiftUpdateSettings: () => null }));
vi.mock('@/components/settings/McpReportTransitionSettings', () => ({ McpReportTransitionSettings: () => null }));
vi.mock('@/components/settings/McpRecordEditSettings', () => ({ McpRecordEditSettings: () => null }));
vi.mock('@/components/settings/McpMasterEditSettings', () => ({ McpMasterEditSettings: () => null }));
vi.mock('@/app/actions/gas', () => ({
    callGasApi: async () => ({ ok: true, data: { status: 'success', folderId: 'synthetic-folder' } }),
}));
vi.mock('@/app/actions/organization', () => ({ updateOrganizationDriveFolder: state.updateFolder }));
vi.mock('@/app/actions/google', () => ({}));
vi.mock('@/app/actions/authSecurity', () => ({}));
vi.mock('@/app/actions/settingsSections', () => ({
    getSettingsSectionsData: async () => ({ ok: true, data: { staffRoles: [], serviceTypes: [], laborPremiumTypes: [] } }),
}));
vi.mock('@/lib/supabase', () => {
    const query = { select: () => query, eq: () => query, single: async () => ({ data: null }) };
    return { supabase: { from: () => query, auth: { getUser: async () => ({ data: { user: null } }) } } };
});

afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('returns only to the fixed management route and retains safe context across settings tabs', async () => {
    state.currentOrg.effectivePermissions.shifts.view = 'all';
    state.params = new URLSearchParams('tab=rules&shiftTab=patterns&month=2027-02&staffId=private&returnTo=https://example.test');
    await act(async () => { render(<SettingsPage />); });
    fireEvent.click(screen.getByRole('tab', { name: '危険な設定' }));
    expect(state.router.replace).toHaveBeenCalledWith('/app/settings?tab=danger&shiftTab=patterns&month=2027-02', { scroll: false });
    fireEvent.click(screen.getByRole('button', { name: 'シフト管理に戻る' }));
    expect(state.router.replace).toHaveBeenLastCalledWith('/app/shifts/manage?shiftTab=patterns&month=2027-02');
});

it.each([['all', 'tab=rules'], ['assigned', 'tab=rules&shiftTab=byStaff']])(
    'omits the return action without a valid management origin or current permission (%s)', async (view, params) => {
        state.currentOrg.effectivePermissions.shifts.view = view;
        state.params = new URLSearchParams(params);
        await act(async () => { render(<SettingsPage />); });
        expect(screen.queryByRole('button', { name: 'シフト管理に戻る' })).toBeNull();
    },
);

it('opens Drive settings and carries only a fixed, authorized export return marker across tabs', async () => {
    state.params = new URLSearchParams('tab=google&from=report-export&clientId=private&returnTo=https://example.test');
    await act(async () => { render(<SettingsPage />); });
    expect(screen.getByRole('tab', { name: 'Google連携' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('Googleドライブ連携')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '勤務・記録ルール' }));
    expect(state.router.replace).toHaveBeenCalledWith('/app/settings?tab=rules&from=report-export', { scroll: false });
    fireEvent.click(screen.getByRole('button', { name: '帳票・出力に戻る' }));
    expect(state.router.replace).toHaveBeenLastCalledWith('/app/reports?view=export');
});

it.each(['integrations', 'reports'] as const)('removes the export route when %s permission is revoked', async area => {
    state.params = new URLSearchParams('tab=google&from=report-export');
    const view = render(<SettingsPage />);
    expect(screen.getByRole('button', { name: '帳票・出力に戻る' })).toBeTruthy();
    try {
        state.currentOrg.effectivePermissions.management[area] = false;
        await act(async () => view.rerender(<SettingsPage />));
        expect(screen.queryByRole('button', { name: '帳票・出力に戻る' })).toBeNull();
        fireEvent.click(screen.getByRole('tab', { name: '勤務・記録ルール' }));
        expect(state.router.replace).toHaveBeenCalledExactlyOnceWith('/app/settings?tab=rules', { scroll: false });
    } finally {
        state.currentOrg.effectivePermissions.management[area] = true;
    }
});

it.each(['tab=google', 'tab=google&from=https://example.test', 'tab=google&from=report-export&from=report-export',
    'tab=google&from=report-export&shiftTab=patterns', 'tab=google&tab=basic&from=report-export'])(
    'does not show return actions for an absent or ambiguous origin (%s)', async query => {
        state.currentOrg.effectivePermissions.shifts.view = 'all';
        state.params = new URLSearchParams(query);
        await act(async () => { render(<SettingsPage />); });
        expect(screen.queryByRole('button', { name: /に戻る/ })).toBeNull();
    },
);

it.each([
    ['帳票・出力に戻る', 'from=report-export', '/app/reports?view=export'],
    ['シフト管理に戻る', 'shiftTab=byStaff&calendarMonth=2027-02', '/app/shifts/manage?shiftTab=byStaff&calendarMonth=2027-02'],
])('blocks %s until destination folder creation completes', async (name, origin, destination) => {
    state.currentOrg.effectivePermissions.shifts.view = 'all';
    state.params = new URLSearchParams('tab=google&' + origin);
    let finish!: () => void;
    state.updateFolder.mockReturnValueOnce(new Promise(resolve => {
        finish = () => resolve({ ok: true, data: null });
    }));
    await act(async () => { render(<SettingsPage />); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '連携フォルダを作成する' })); });
    expect(state.updateFolder).toHaveBeenCalledExactlyOnceWith('test-org', 'synthetic-folder');
    const button = screen.getByRole<HTMLButtonElement>('button', { name });
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(state.router.replace).not.toHaveBeenCalled();
    await act(async () => finish());
    expect(screen.getByText('synthetic-folder')).toBeTruthy();
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(state.router.replace).toHaveBeenCalledExactlyOnceWith(destination);
});

it('mounts integration settings without duplicate sibling keys', async () => {
    state.params = new URLSearchParams('tab=google');
    const error = vi.spyOn(console, 'error');
    try {
        await act(async () => { render(<SettingsPage />); });
        expect(screen.getByText(/外部AIサービスの選定/)).toBeTruthy();
        expect(error.mock.calls.some(call => call.join(' ').includes('same key'))).toBe(false);
    } finally {
        error.mockRestore();
    }
});
