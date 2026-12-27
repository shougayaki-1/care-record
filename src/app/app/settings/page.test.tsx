// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import SettingsPage from './page';

const state = vi.hoisted(() => ({
    params: new URLSearchParams(),
    router: { replace: vi.fn(), push: vi.fn() },
    currentOrg: {
        id: 'test-org',
        effectivePermissions: { shifts: { view: 'all', edit: 'none' }, management: { organization: true } },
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
vi.mock('@/app/actions/gas', () => ({}));
vi.mock('@/app/actions/organization', () => ({}));
vi.mock('@/app/actions/google', () => ({}));
vi.mock('@/app/actions/authSecurity', () => ({}));
vi.mock('@/app/actions/settingsSections', () => ({
    getSettingsSectionsData: async () => ({ ok: true, data: { staffRoles: [], serviceTypes: [], laborPremiumTypes: [] } }),
}));
vi.mock('@/lib/supabase', () => {
    const query = { select: () => query, eq: () => query, single: async () => ({ data: null }) };
    return { supabase: { from: () => query } };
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
