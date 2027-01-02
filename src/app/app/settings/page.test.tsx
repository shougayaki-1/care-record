// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import SettingsPage from './page';
import { completeReportExportSettingsReturn, rememberReportExportSettingsReturn } from '@/utils/reportExportSettingsReturn';
import { RouterContext } from 'next/dist/shared/lib/router-context.shared-runtime';
import type { NextRouter } from 'next/router';
import { invalidateWorkspaceSession } from '@/utils/workspaceSessionBoundary';

const state = vi.hoisted(() => ({
    params: new URLSearchParams(), userId: 'synthetic-user',
    updateFolder: vi.fn(), sections: vi.fn(), toast: vi.fn(), access: vi.fn(), office: vi.fn(),
    work: vi.fn(), mcp: vi.fn(), details: vi.fn(), grant: vi.fn(), disconnect: vi.fn(),
    router: { replace: vi.fn(), push: vi.fn() },
    currentOrg: {
        id: 'test-org', name: '合成事業所', role: 'member',
        effectivePermissions: { shifts: { view: 'all', edit: 'none' }, management: { staffs: false, organization: true, reports: true, integrations: true } },
    },
}));
vi.mock('next/navigation', () => ({ useRouter: () => state.router, useSearchParams: () => state.params }));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => ({ currentOrg: state.currentOrg, userId: state.userId, loading: false }) }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: state.toast }) }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => vi.fn() }));
vi.mock('@/hooks/useReauth', () => ({ useReauth: () => ({}) }));
vi.mock('@/hooks/useSettingsCalendarSync', () => ({ useSettingsCalendarSync: () => ({ clearSyncStatus: vi.fn() }) }));
vi.mock('@/components/settings/LaborPremiumSettings', () => ({ default: () => null }));
vi.mock('@/components/settings/ServiceTypeSettings', () => ({ default: () => null }));
vi.mock('@/components/settings/StaffRoleSettings', () => ({ default: () => null }));
vi.mock('@/components/settings/McpImportSettings', () => ({ McpImportSettings: () => {
    state.mcp();
    return <input aria-label="AI提供先" />;
} }));
vi.mock('@/app/actions/normalPayroll', () => ({ getPayrollSettingsBlockers: vi.fn() }));
vi.mock('@/app/actions/attendanceSettings', () => ({ getAttendanceAccess: state.access, getAttendanceSettings: state.office }));
vi.mock('@/app/actions/attendanceWork', () => ({ readWorkSettings: state.work }));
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
vi.mock('@/app/actions/organization', () => ({ updateOrganizationDriveFolder: state.updateFolder, disconnectGoogleCalendar: state.disconnect }));
vi.mock('@/app/actions/google', () => ({}));
vi.mock('@/app/actions/authSecurity', () => ({ takeProviderReauthGrant: state.grant }));
vi.mock('@/app/actions/settingsSections', () => ({
    getSettingsSectionsData: state.sections,
}));
vi.mock('@/lib/supabase', () => {
    const query = { select: () => query, eq: () => query, single: state.details };
    return { supabase: { from: () => query, auth: { getUser: async () => ({ data: { user: null } }) } } };
});

state.sections.mockResolvedValue({ ok: true, data: { staffRoles: [], serviceTypes: [], laborPremiumTypes: [] } });
state.details.mockResolvedValue({ data: { google_folder_id: null, google_calendar_id: null } });
state.access.mockResolvedValue({ ok: true, data: {} });
state.work.mockResolvedValue({ ok: true, data: { staff: [{ id: 'staff', name: '合成職員' }] } });
state.office.mockResolvedValue({ ok: true, data: { office: { version: 1, enabled: false, manualApproval: false, employerConfirmed: false }, groups: [], staff: [], members: [] } });
afterEach(() => {
    cleanup();
    state.currentOrg.role = 'member';
    state.userId = 'synthetic-user';
    state.currentOrg.effectivePermissions.management.staffs = false;
    invalidateWorkspaceSession();
    vi.clearAllMocks();
    state.access.mockResolvedValue({ ok: true, data: {} });
});

it('returns only to the fixed management route and retains safe context across settings tabs', async () => {
    state.currentOrg.effectivePermissions.shifts.view = 'all';
    state.params = new URLSearchParams('tab=rules&shiftTab=patterns&month=2027-02&staffId=private&returnTo=https://example.test');
    await act(async () => { render(<SettingsPage />); });
    fireEvent.click(screen.getByRole('tab', { name: '脱退・削除' }));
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
    fireEvent.click(screen.getByRole('tab', { name: '記録・統計' }));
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
        fireEvent.click(screen.getByRole('tab', { name: '記録・統計' }));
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
        expect(screen.queryByText(/外部AIサービスの選定/)).toBeNull();
        fireEvent.click(screen.getByRole('tab', { name: 'AI連携' }));
        expect(screen.getByText(/外部AIサービスの選定/)).toBeTruthy();
        expect(error.mock.calls.some(call => call.join(' ').includes('same key'))).toBe(false);
    } finally {
        error.mockRestore();
    }
});

it('searches authorized labels only, loading each section on first open and retaining unsaved edits', async () => {
    state.params = new URLSearchParams();
    await act(async () => { render(<SettingsPage />); });
    const draft = screen.getByRole<HTMLInputElement>('textbox', { name: '事業所名' });
    fireEvent.change(draft, { target: { value: '編集中の名称' } });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'ＭＣＰ　記録送信' } });
    expect(state.sections).not.toHaveBeenCalled();
    expect(state.office).not.toHaveBeenCalled();
    expect(state.work).not.toHaveBeenCalled();
    expect(state.mcp).not.toHaveBeenCalled();
    expect(state.details).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /AIアプリ.*記録送信/ }));
    expect(screen.getByRole('textbox', { name: 'AI提供先' })).toBeTruthy();
    expect(state.details).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: '記録・統計' }));
    await waitFor(() => expect(state.sections).toHaveBeenCalledExactlyOnceWith('test-org'));
    fireEvent.click(screen.getByRole('tab', { name: '基本' }));
    expect(screen.getByRole('textbox', { name: '事業所名' })).toBe(draft);
    expect(draft.value).toBe('編集中の名称');
    expect(JSON.stringify(state.router.replace.mock.calls)).not.toContain('記録送信');
    expect(state.office).not.toHaveBeenCalled();
    expect(state.work).not.toHaveBeenCalled();
});

it('shows authorized staff results by ID without mounting a payroll editor or placing names in the URL', async () => {
    state.params = new URLSearchParams();
    state.currentOrg.role = 'owner';
    state.currentOrg.effectivePermissions.management.staffs = true;
    await act(async () => { render(<SettingsPage />); });
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '時給　合成' } });
    expect(state.work).not.toHaveBeenCalled();
    expect(state.office).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '職員名の候補を確認' }));
    const target = await screen.findByRole('link', { name: '合成職員の雇用契約・給与条件' });
    expect(target.getAttribute('href')).toBe('/app/staff?staff=staff&pane=payroll');
    expect(JSON.stringify(state.router.replace.mock.calls)).not.toContain('合成');
    expect(state.sections).not.toHaveBeenCalled();
    expect(state.work).toHaveBeenCalledExactlyOnceWith('test-org');
    expect(state.router.replace).not.toHaveBeenCalled();
});

it('hides revoked sections and their search results before attempting any reads', async () => {
    state.params = new URLSearchParams('tab=google');
    state.currentOrg.effectivePermissions.management.integrations = false;
    try {
        await act(async () => { render(<SettingsPage />); });
        fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Google' } });
        expect(screen.queryByRole('tab', { name: 'Google連携' })).toBeNull();
        expect(screen.queryByRole('tab', { name: 'AI連携' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Google連携' })).toBeNull();
        expect(state.details).not.toHaveBeenCalled();
        expect(state.mcp).not.toHaveBeenCalled();
    } finally {
        state.currentOrg.effectivePermissions.management.integrations = true;
    }
});

it('consumes an OAuth callback once and does not combine it with ordinary navigation state', async () => {
    state.params = new URLSearchParams('success=calendar_connected&tab=google&from=report-export');
    const page = render(<SettingsPage />);
    await act(async () => page.rerender(<SettingsPage />));
    expect(state.toast).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('カレンダー'), 'success');
    expect(screen.queryByRole('button', { name: '帳票・出力に戻る' })).toBeNull();
    expect(screen.getByRole('tab', { name: 'Google連携' }).getAttribute('aria-selected')).toBe('true');
    expect(state.details).toHaveBeenCalledTimes(1);
});

it('does not resume a step-up payload against a different organization', async () => {
    state.params = new URLSearchParams('stepup=1&action=disconnect_calendar&reauthOrg=elsewhere&tab=rules');
    state.grant.mockResolvedValueOnce({ ok: true, data: { token: 'test-grant' } });
    const page = render(<SettingsPage />);
    await waitFor(() => expect(state.toast).toHaveBeenCalledWith(expect.stringContaining('事業所と一致しません'), 'error'));
    await act(async () => page.rerender(<SettingsPage />));
    expect(state.grant).toHaveBeenCalledExactlyOnceWith('external_secret_change');
    expect(state.disconnect).not.toHaveBeenCalled();
    expect(state.sections).not.toHaveBeenCalled();
});

it('uses AI and Google tabs separately, retaining the selected AI editor and its draft', async () => {
    state.params = new URLSearchParams('tab=ai&feature=import');
    await act(async () => { render(<SettingsPage />); });
    expect(screen.getByRole('tab', { name: 'AI連携' }).getAttribute('aria-selected')).toBe('true');
    const draft = screen.getByRole<HTMLInputElement>('textbox', { name: 'AI提供先' });
    fireEvent.change(draft, { target: { value: '合成入力' } });
    expect(state.details).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '設定する機能を変更' }));
    fireEvent.click(screen.getByRole('button', { name: 'シフト参照' }));
    expect(state.router.replace).toHaveBeenLastCalledWith('/app/settings?tab=ai&feature=shift-read', { scroll: false });
    fireEvent.click(screen.getByRole('tab', { name: 'Google連携' }));
    await waitFor(() => expect(state.details).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('tab', { name: 'AI連携' }));
    expect(state.router.replace).toHaveBeenLastCalledWith('/app/settings?tab=ai&feature=shift-read', { scroll: false });
    fireEvent.click(screen.getByRole('button', { name: '設定する機能を変更' }));
    fireEvent.click(screen.getByRole('button', { name: '記録送信' }));
    expect(screen.getByRole<HTMLInputElement>('textbox', { name: 'AI提供先' }).value).toBe('合成入力');
});

it('links to specialist settings without mounting a duplicate editor and preserves a valid origin', async () => {
    state.currentOrg.role = 'owner';
    state.params = new URLSearchParams('tab=rules&shiftTab=patterns&month=2027-02&returnTo=https://example.test');
    await act(async () => { render(<SettingsPage />); });
    expect(screen.queryByRole('tab', { name: '勤怠・給与規則' })).toBeNull();
    expect(screen.getByRole('link', { name: '勤怠・給与設定' }).getAttribute('href'))
        .toBe('/app/attendance-v2/settings?shiftTab=patterns&month=2027-02');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '法定休日' } });
    expect(screen.getByRole('link', { name: '正式な勤務規則' }).getAttribute('href'))
        .toBe('/app/attendance-v2/settings/work?shiftTab=patterns&month=2027-02');
    expect(screen.getByRole('link', { name: '休日・休暇・上限' })).toBeTruthy();
    expect(state.work).not.toHaveBeenCalled();
    expect(state.office).not.toHaveBeenCalled();
});

it('opens only the existing authorized rules route from the old attendance tab', async () => {
    state.params = new URLSearchParams('tab=attendance&returnTo=https://example.test');
    state.access.mockResolvedValue({ ok: true, data: { work_settings: true } });
    await act(async () => { render(<SettingsPage />); });
    await waitFor(() => expect(state.router.replace).toHaveBeenCalledExactlyOnceWith('/app/attendance-v2/settings/work'));
    expect(state.work).not.toHaveBeenCalled();
    expect(screen.queryByRole('tab', { name: '勤怠・給与規則' })).toBeNull();
});

it('keeps general and limited payroll access separate instead of redirecting to inaccessible rules', async () => {
    state.params = new URLSearchParams('tab=attendance');
    state.access.mockResolvedValue({ ok: true, data: { any_payroll_manage: true } });
    await act(async () => { render(<SettingsPage />); });
    expect(await screen.findByText(/指定された勤務規則は現在の権限では編集できません/)).toBeTruthy();
    expect(state.router.replace).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: '勤怠・給与設定' }).getAttribute('href')).toBe('/app/attendance-v2/settings');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '給与条件' } });
    expect(screen.getByRole('link', { name: '給与条件' }).getAttribute('href')).toBe('/app/attendance-v2/settings/payroll');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '法定休日' } });
    expect(screen.queryByRole('link', { name: '正式な勤務規則' })).toBeNull();
    expect(state.work).not.toHaveBeenCalled();
});

it('does not expose the specialist link or editor when no specialist permission was returned', async () => {
    state.params = new URLSearchParams('tab=attendance');
    await act(async () => { render(<SettingsPage />); });
    expect(await screen.findByText(/指定された勤務規則は現在の権限では編集できません/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: '勤怠・給与設定' })).toBeNull();
    expect(state.router.replace).not.toHaveBeenCalled();
    expect(state.work).not.toHaveBeenCalled();
});

it('does not replace the callback route with the retired attendance tab even for the owner', async () => {
    state.currentOrg.role = 'owner';
    state.params = new URLSearchParams('tab=attendance&success=calendar_connected');
    await act(async () => { render(<SettingsPage />); });
    expect(screen.getByRole('tab', { name: 'Google連携' }).getAttribute('aria-selected')).toBe('true');
    expect(state.router.replace).not.toHaveBeenCalled();
});

const exportShift = '60000000-0000-4000-8000-000000000001';
function rememberExport(userId = state.userId) {
    return rememberReportExportSettingsReturn({ userId, organizationId: 'test-org' }, {
        organizationId: 'test-org', filterClientId: 'all', filterStatus: 'approved', startDate: '2027-01-02',
        endDate: '2027-01-08', filterShiftId: exportShift, onlyPending: false, order: 'asc', orderBy: 'start_at',
    }, false)!;
}
it('preserves only the opaque export receipt across tabs and returns to the original filtered shift once', async () => {
    const token = rememberExport();
    expect(token).toBeTruthy();
    state.currentOrg.role = 'owner';
    state.params = new URLSearchParams('tab=google&from=report-export&exportReturn=' + token + '&shiftId=untrusted&returnTo=https://example.invalid');
    await act(async () => { render(<SettingsPage />); });
    expect(screen.getByRole('link', { name: '勤怠・給与設定' }).getAttribute('href')).toBe('/app/attendance-v2/settings?from=report-export&exportReturn=' + token);
    fireEvent.click(screen.getByRole('tab', { name: '記録・統計' }));
    expect(state.router.replace).toHaveBeenCalledWith('/app/settings?tab=rules&from=report-export&exportReturn=' + token, { scroll: false });
    fireEvent.click(screen.getByRole('button', { name: '帳票・出力に戻る' }));
    const returned = new URL(state.router.replace.mock.calls.at(-1)![0], 'https://example.invalid');
    expect(returned.pathname).toBe('/app/reports');
    expect(Object.fromEntries(returned.searchParams)).toMatchObject({
        view: 'export', shiftId: exportShift, clientId: 'all', recordStatus: 'approved',
        from:'2027-01-02', to:'2027-01-08', order:'asc', orderBy:'start_at', status:'all',
    });
    expect(returned.searchParams.has('exportReturn')).toBe(false);
    expect(returned.searchParams.has('returnTo')).toBe(false);
    state.router.replace.mockClear();
    fireEvent.click(screen.getByRole('button', { name: '帳票・出力に戻る' }));
    expect(screen.getByText(/元の帳票の検索条件を復元できません/)).toBeTruthy();
    expect(state.router.replace).not.toHaveBeenCalled();
});

it.each(['malformed', 'duplicate', 'different-actor', 'aborted'] as const)('never falls back to broad export when a supplied receipt cannot be restored (%s)', async kind => {
    const token = rememberExport(kind === 'different-actor' ? 'other-user' : state.userId);
    const suffix = kind === 'malformed' ? 'https%3A%2F%2Fexample.invalid'
        : kind === 'duplicate' ? token + '&exportReturn=' + token : token;
    if (kind === 'aborted') invalidateWorkspaceSession();
    state.params = new URLSearchParams('tab=google&from=report-export&exportReturn=' + suffix);
    await act(async () => { render(<SettingsPage />); });
    fireEvent.click(screen.getByRole('tab', { name: '記録・統計' }));
    expect(state.router.replace).toHaveBeenCalledExactlyOnceWith('/app/settings?tab=rules&from=report-export&exportReturn=' +
        (kind === 'malformed' || kind === 'duplicate' ? 'invalid' : token), { scroll: false });
    state.router.replace.mockClear();
    fireEvent.click(screen.getByRole('button', { name: '帳票・出力に戻る' }));
    expect(state.router.replace).not.toHaveBeenCalled();
    expect(screen.getByText(/元の帳票の検索条件を復元できません/)).toBeTruthy();
});

it.each([
    ['勤怠・給与設定', '/app/attendance-v2/settings'],
    ['正式な勤務規則', '/app/attendance-v2/settings/work'],
] as const)('uses the actual Next Link client transition to %s and keeps the document-local receipt', async (label, path) => {
    const token = rememberExport();
    state.currentOrg.role = 'owner';
    state.params = new URLSearchParams('tab=google&from=report-export&exportReturn=' + token);
    // The actual, unmocked next/link consumes Next's Pages router context
    // in this DOM runner; the App Router build uses its client Link alias.
    const push = vi.fn().mockResolvedValue(true);
    const router = { push, prefetch: vi.fn().mockResolvedValue(undefined),
        pathname: '/app/settings', asPath: '/app/settings?' + state.params,
        route: '/app/settings', query: {}, isReady: true } as unknown as NextRouter;
    await act(async () => { render(<RouterContext.Provider value={router}><SettingsPage /></RouterContext.Provider>); });
    if (label === '正式な勤務規則') fireEvent.change(screen.getByRole('searchbox'), { target: { value: '法定休日' } });
    const link = screen.getByRole('link', { name: label });
    const href = path + '?from=report-export&exportReturn=' + token;
    expect(link.getAttribute('href')).toBe(href);
    expect(fireEvent.click(link)).toBe(false); // Native document navigation is prevented.
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1));
    expect(push.mock.calls[0][0]).toBe(href);
    expect(completeReportExportSettingsReturn({ userId: state.userId, organizationId: 'test-org' }, token)).toContain('shiftId=' + exportShift);
});
