'use client';
import { getActionErrorMessage, readActionResult } from '@/utils/actionResult';

import { GOOGLE_CONNECTION_LABELS, googleConnectionMessage } from '@/utils/googleSync';

import { useEffect, useState, useRef, Suspense } from 'react';
import Link from 'next/link';
import { shiftReturnQuery } from '@/features/shifts/rulesNavigation';
import { checkManagementPermission, checkShiftPermission } from '@/utils/permissions';
import {
  Box, Typography, Alert, CircularProgress, Stack, Tabs, Tab, List, ListItemButton, ListItemText
} from '@/components/ui/mui';
import { AppButton, AppDialog, AppTextField, PageBody, PageLayout, InnerPageHeader } from '@/components/ui';
import { useFetchData } from '@/hooks/useFetchData';
import { getAttendanceAccess } from '@/app/actions/attendanceSettings';
import { readWorkSettings } from '@/app/actions/attendanceWork';
import { SettingsSearch, areas, type Area, type StaffOption } from './SettingsSearch';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { completeReportExportSettingsReturn, reportExportSettingsToken } from '@/utils/reportExportSettingsReturn';
import { OrganizationBasics } from '@/components/settings/OrganizationBasics';
import { GoogleIntegrationSettings } from '@/components/settings/GoogleIntegrationSettings';
import { McpImportSettings } from '@/components/settings/McpImportSettings';
import { McpRecordReadSettings } from '@/components/settings/McpRecordReadSettings';
import { McpPersonSearchSettings } from '@/components/settings/McpPersonSearchSettings';
import { McpShiftReadSettings } from '@/components/settings/McpShiftReadSettings';
import { McpShiftCreateSettings } from '@/components/settings/McpShiftCreateSettings';
import { McpKpiSettings } from '@/components/settings/McpKpiSettings';
import { McpShiftCancelSettings } from '@/components/settings/McpShiftCancelSettings';
import { McpShiftUpdateSettings } from '@/components/settings/McpShiftUpdateSettings';
import { McpReportTransitionSettings } from '@/components/settings/McpReportTransitionSettings';
import { McpRecordEditSettings } from '@/components/settings/McpRecordEditSettings';
import { McpMasterEditSettings } from '@/components/settings/McpMasterEditSettings';
import { OrganizationDangerSettings } from '@/components/settings/OrganizationDangerSettings';

import { supabase } from '@/lib/supabase';
import { useWorkspace, type Workspace } from '@/context/WorkspaceContext';
import { useRouter, useSearchParams } from 'next/navigation';
import { callGasApi } from '@/app/actions/gas';
import { deleteOrganization, disconnectGoogleCalendar, leaveOrganization, updateOrganizationDriveFolder, updateOrganizationName } from '@/app/actions/organization';
import { useSettingsCalendarSync } from '@/hooks/useSettingsCalendarSync';
import { useToast } from '@/components/ui/ToastProvider';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { getGoogleAuthUrlAction, getGoogleConnectionHealth, type GoogleConnectionState } from '@/app/actions/google';
import LaborPremiumSettings from '@/components/settings/LaborPremiumSettings';
import ServiceTypeSettings from '@/components/settings/ServiceTypeSettings';
import StaffRoleSettings from '@/components/settings/StaffRoleSettings';
import { getSettingsSectionsData } from '@/app/actions/settingsSections';
import { takeProviderReauthGrant } from '@/app/actions/authSecurity';
import { useReauth } from '@/hooks/useReauth';

// reauth_grants の purpose のうち、この画面で発行し得るもの
// OAuth step-up 再認証の往復から戻ってきた後に再開する操作
type StepUpResumeAction = 'connect_calendar' | 'reauthorize_calendar' | 'disconnect_calendar' | 'delete_org';

type GasResponse = {
    status: string;
    folderId?: string;
    folderUrl?: string;
    calendarId?: string;
    message?: string;
    shareStatus?: string;
    shareMessage?: string;
};

const mcpControls = [
    { id: 'import', group: '記録', label: '記録送信', Form: McpImportSettings },
    { id: 'record-read', group: '記録', label: '記録参照', Form: McpRecordReadSettings },
    { id: 'record-edit', group: '記録', label: '記録変更', Form: McpRecordEditSettings },
    { id: 'report-transition', group: '記録', label: '記録承認・差戻し', Form: McpReportTransitionSettings },
    { id: 'person-search', group: '利用者・職員', label: '利用者・スタッフ検索', Form: McpPersonSearchSettings },
    { id: 'shift-read', group: 'シフト', label: 'シフト参照', Form: McpShiftReadSettings },
    { id: 'shift-create', group: 'シフト', label: 'シフト作成', Form: McpShiftCreateSettings },
    { id: 'shift-update', group: 'シフト', label: 'シフト変更', Form: McpShiftUpdateSettings },
    { id: 'shift-cancel', group: 'シフト', label: 'シフト取消・論理削除', Form: McpShiftCancelSettings },
    { id: 'kpi', group: '統計', label: '集計参照', Form: McpKpiSettings },
    { id: 'master-edit', group: '利用者・職員', label: 'マスタ変更', Form: McpMasterEditSettings },
] as const;

function SettingsContent({ currentOrg }: { currentOrg: Workspace }) {
    const { refreshWorkspace, userId } = useWorkspace();
    const router = useRouter();
    const searchParams = useSearchParams();
    const { showToast } = useToast();
    const confirm = useConfirm();
    const canEditOrganization = checkManagementPermission(currentOrg.effectivePermissions, 'organization');
    const canManageIntegrations = checkManagementPermission(currentOrg.effectivePermissions, 'integrations');
    const canManageStaff = checkManagementPermission(currentOrg.effectivePermissions, 'staffs');
    const canManageAccounts = checkManagementPermission(currentOrg.effectivePermissions, 'accounts');
    const owner = currentOrg.role === 'owner';
    const canDeleteOrganization = owner && checkManagementPermission(currentOrg.effectivePermissions, 'organizationDelete');
    const access = useFetchData(() => readActionResult(getAttendanceAccess(currentOrg.id)), null,
        !owner, undefined, currentOrg.id);
    const canManageWork = owner || (!access.loading && !access.error && !!access.data?.work_settings);
    const canManagePayroll = owner || (!access.loading && !access.error && !!access.data?.payroll_manage);
    const canOpenPayrollSettings = canManagePayroll || (!access.loading && !access.error && !!access.data?.any_payroll_manage);
    const canOpenSpecialist = canManageWork || canOpenPayrollSettings || (!access.loading && !access.error && !!access.data?.payroll_settings);
    const tabs = areas.filter(tab => {
        if (tab.id === 'basic' || tab.id === 'rules') return canEditOrganization;
        if (tab.id === 'google' || tab.id === 'ai') return canManageIntegrations;
        return true;
    });
    const callback = ['action', 'stepup', 'reauthOrg', 'stepupError', 'success', 'error'].some(key => searchParams.has(key));
    const feature = !callback && searchParams.getAll('feature').length === 1
        ? mcpControls.find(item => item.id === searchParams.get('feature'))?.id : undefined;
    const requestedTab = !callback && searchParams.getAll('tab').length === 1 ? searchParams.get('tab') : undefined;
    // The old Google tab URL still selects Google. Explicit legacy feature
    // links enter the AI tab, but arbitrary query values never mount an editor.
    const calendarCallback = !searchParams.has('stepup') && !searchParams.has('reauthOrg') && !searchParams.has('stepupError')
        && (searchParams.get('success') === 'calendar_connected' || searchParams.has('error'));
    const requested = calendarCallback && canManageIntegrations ? 'google'
        : feature && (!requestedTab || requestedTab === 'google') ? 'ai' : requestedTab;
    const [tab, setTab] = useState<Area>(() => areas.find(area => area.id === requested)?.id ?? tabs[0].id);
    const active = tabs.find(area => area.id === tab)?.id ?? tabs[0].id;
    const [opened, setOpened] = useState<Area[]>([active]);
    const [integration, setIntegration] = useState<string>(feature ?? 'import');
    const [openedIntegrations, setOpenedIntegrations] = useState<string[]>(active === 'ai' ? [feature ?? 'import'] : []);
    const [staffOptions, setStaffOptions] = useState<StaffOption[] | null>(null);
    const [staffLoading, setStaffLoading] = useState(false);
    const [staffError, setStaffError] = useState(false);
    const staffBusy = useRef(false);
    const [showIntegrationList, setShowIntegrationList] = useState(false);

    async function readStaffOptions() {
        if (!canManageStaff || !canManageWork || staffBusy.current) return;
        staffBusy.current = true;
        setStaffLoading(true);
        setStaffError(false);
        const lifetime = captureWorkspaceSession();
        try {
            const result = await readActionResult(readWorkSettings(currentOrg.id));
            if (!lifetime.aborted) setStaffOptions(result.staff.map(({ id, name }) => ({ id, name })));
        } catch {
            if (!lifetime.aborted) { setStaffOptions(null); setStaffError(true); }
        } finally {
            staffBusy.current = false;
            if (!lifetime.aborted) setStaffLoading(false);
        }
    }
    // Keep previously opened editors alive for unsaved input, without mounting
    // unrelated forms or loading protected data to populate the search box.
    if (!opened.includes(active)) setOpened([...opened, active]);
    if (active === 'ai' && !openedIntegrations.includes(integration)) setOpenedIntegrations([...openedIntegrations, integration]);

    useEffect(() => {
        const target = areas.find(area => area.id === requested);
        if (!target) return;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- Same-page links update the selected, allowlisted editor.
        setTab(target.id);
        if (target.id === 'ai' && feature) setIntegration(feature);
    }, [requested, feature]);

    // A return marker is a navigation hint only. Never carry selected records,
    // arbitrary destinations or multiple competing origins through settings.
    const shiftQuery = !callback && !searchParams.has('from') && !searchParams.has('exportReturn') && currentOrg?.effectivePermissions.shifts.view === 'all'
        && checkManagementPermission(currentOrg.effectivePermissions, 'organization')
        ? shiftReturnQuery(searchParams) : undefined;

    const canReturnToExport = !callback && currentOrg && checkManagementPermission(currentOrg.effectivePermissions, 'reports')
        && checkManagementPermission(currentOrg.effectivePermissions, 'integrations')
        && searchParams.getAll('from').length === 1 && searchParams.get('from') === 'report-export'
        && !searchParams.has('shiftTab') && searchParams.getAll('tab').length === 1
        && (requestedTab === 'attendance' || areas.some(tab => tab.id === searchParams.get('tab')));
    const exportToken = canReturnToExport ? reportExportSettingsToken(searchParams) : null;
    const [failedExportReturn, setFailedExportReturn] = useState<string | null>(null);
    const returnQuery = canReturnToExport
        ? new URLSearchParams({ from: 'report-export', ...(exportToken !== null ? { exportReturn: exportToken } : {}) }).toString()
        : shiftQuery;
    function returnToExport() {
        if (!canReturnToExport) return;
        const destination = exportToken === null ? '/app/reports?view=export'
            : completeReportExportSettingsReturn({ userId, organizationId: currentOrg.id }, exportToken);
        if (destination) router.replace(destination);
        else setFailedExportReturn(exportToken);
    }
    const specialistHref = '/app/attendance-v2/settings' + (returnQuery ? '?' + returnQuery : '');
    const legacyWorkHref = '/app/attendance-v2/settings/work' + (returnQuery ? '?' + returnQuery : '');
    const legacyAttendance = requestedTab === 'attendance';
    useEffect(() => {
        // The retired tab opened the ordinary rules editor; preserve approved
        // direct links only for its former authorisation scope.
        if (legacyAttendance && canManageWork && !callback) router.replace(legacyWorkHref);
    }, [legacyAttendance, canManageWork, callback, legacyWorkHref, router]);

    const selectTab = (next: Area, control?: string) => {
        if (!tabs.some(area => area.id === next)) return;
        const selected = mcpControls.find(item => item.id === control)?.id ?? integration;
        setTab(next);
        if (next === 'ai') { setIntegration(selected); setShowIntegrationList(false); }
        router.replace('/app/settings?tab=' + next + (next === 'ai' ? '&feature=' + selected : '')
            + (returnQuery ? '&' + returnQuery : ''), { scroll: false });
    };
    const [orgName, setOrgName] = useState(currentOrg.name ?? '');
    const [googleFolderId, setGoogleFolderId] = useState<string | null>(null);
    const [googleCalendarId, setGoogleCalendarId] = useState<string | null>(null);
    const [googleConnectionState, setGoogleConnectionState] = useState<GoogleConnectionState>('disconnected');
    const [driveUrl, setDriveUrl] = useState('');
    
    const [saving, setSaving] = useState(false);
    const [connecting, setConnecting] = useState(false);
    const [connectingCal, setConnectingCal] = useState(false);
    const [message, setMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null);
    
    const [openDeleteDialog, setOpenDeleteDialog] = useState(false);
    const [openLeaveDialog, setOpenLeaveDialog] = useState(false);
    const [confirmInput, setConfirmInput] = useState('');
    const { requestReauth, reauthDialog } = useReauth();

    const sections = useFetchData(() => readActionResult(getSettingsSectionsData(currentOrg.id)), null,
        canEditOrganization && opened.includes('rules'), undefined, currentOrg.id);
    const [googleRead, setGoogleRead] = useState<'idle' | 'ready' | 'error'>('idle');
    const readGoogle = canManageIntegrations && active === 'google';
    const canRepairCalendarSync = Boolean(readGoogle
        && checkShiftPermission(currentOrg.effectivePermissions, 'edit', true)
        && currentOrg.effectivePermissions.shifts.edit === 'all');

    useEffect(() => {
        if (!readGoogle || googleRead !== 'idle') return;
        let current = true;
        void (async () => {
            try {
                const { data, error } = await supabase.from('organizations')
                    .select('google_folder_id, google_calendar_id, google_connection_status')
                    .eq('id', currentOrg.id).single();
                if (!current) return;
                if (error || !data) { setGoogleRead('error'); return; }
                setGoogleFolderId(data.google_folder_id);
                setGoogleCalendarId(data.google_calendar_id);
                setGoogleConnectionState((data.google_connection_status as GoogleConnectionState | null)
                    || (data.google_calendar_id ? 'temporarily_unavailable' : 'disconnected'));
                setDriveUrl(data.google_folder_id ? 'https://drive.google.com/drive/folders/' + data.google_folder_id : '');
                setGoogleRead('ready');
            } catch {
                if (current) setGoogleRead('error');
            }
        })();
        return () => { current = false; };
    }, [currentOrg.id, googleRead, readGoogle]);

    useEffect(() => {
        if (!readGoogle || !googleCalendarId) return;
        let current = true;
        void readActionResult(getGoogleConnectionHealth(currentOrg.id))
            .then(({ state }) => { if (current) setGoogleConnectionState(state); })
            .catch(() => { if (current) setGoogleConnectionState('temporarily_unavailable'); });
        return () => { current = false; };
    }, [currentOrg.id, googleCalendarId, readGoogle]);

    // Google OAuth コールバック後のトースト表示
    const oauthHandled = useRef(false);
    useEffect(() => {
        if (oauthHandled.current) return;
        const successMsg = searchParams.get('success');
        const errorMsg = searchParams.get('error');

        if (successMsg === 'calendar_connected') {
            oauthHandled.current = true;
            showToast('Googleカレンダーの連携・認証を更新しました。', 'success');
            // パラメータを消去（replaceはエラーを防ぐため今回はシンプルにURLを上書き）
            window.history.replaceState(null, '', '/app/settings?tab=google');
        } else if (errorMsg) {
            oauthHandled.current = true;
            const state = errorMsg.startsWith('google_') ? errorMsg.slice('google_'.length) : '';
            const message = Object.hasOwn(GOOGLE_CONNECTION_LABELS, state)
                ? googleConnectionMessage(state as GoogleConnectionState) : null;
            showToast(message || 'Googleカレンダーの連携に失敗しました。もう一度お試しください。', 'error');
            window.history.replaceState(null, '', '/app/settings?tab=google');
        }
    }, [searchParams, showToast]);

    // OAuth step-up再認証(/auth/reauth-callback)から戻ってきた際、中断していた操作を再開する。
    const stepupHandledRef = useRef(false);
    useEffect(() => {
        const stepupError = searchParams.get('stepupError');
        if (stepupHandledRef.current) return;
        if (stepupError) {
            stepupHandledRef.current = true;
            window.history.replaceState(null, '', '/app/settings');
            showToast('本人確認に失敗しました。もう一度お試しください。', 'error');
            return;
        }
        const stepup = searchParams.get('stepup');
        const action = searchParams.get('action') as StepUpResumeAction | null;
        if (stepup !== '1' || !action) return;
        stepupHandledRef.current = true;
        window.history.replaceState(null, '', '/app/settings');

        const lifetime = captureWorkspaceSession();
        (async () => {
            try {
                const grant = await readActionResult(takeProviderReauthGrant(action === 'delete_org' ? 'organization_delete' : 'external_secret_change'));
                if (lifetime.aborted) return;
                if (searchParams.get('reauthOrg') !== currentOrg.id) {
                    showToast('本人確認を開始した事業所と一致しません。もう一度お試しください。', 'error');
                    return;
                }
                if (action === 'delete_org' ? !canDeleteOrganization : !canManageIntegrations) {
                    showToast('この操作の権限がありません。', 'error');
                    return;
                }
                if (!grant) {
                    showToast('再認証の有効期限が切れました。もう一度お試しください。', 'error');
                    return;
                }
                if (action === 'connect_calendar' || action === 'reauthorize_calendar') {
                    setConnectingCal(true);
                    const url = await readActionResult(getGoogleAuthUrlAction(
                        currentOrg.id,
                        action === 'reauthorize_calendar' ? 'reauthorize' : 'connect',
                        grant.token,
                    ));
                    window.location.href = url;
                } else if (action === 'disconnect_calendar') {
                    await readActionResult(disconnectGoogleCalendar(currentOrg.id, grant.token));
                    setGoogleCalendarId(null);
                    setGoogleRead('idle');
                    window.history.replaceState(null, '', '/app/settings?tab=google');
                    setTab('google');
                    showToast('連携を解除しました');
                } else if (action === 'delete_org') {
                    await readActionResult(deleteOrganization(currentOrg.id, grant.token));
                    showToast('事業所を削除しました');
                    window.location.href = '/setup';
                }
            } catch (e) {
                console.error(e);
                showToast('操作に失敗しました', 'error');
                setConnectingCal(false);
            }
        })();
    }, [searchParams, currentOrg, showToast, canDeleteOrganization, canManageIntegrations]);

    const handleSave = async () => {
        if (!orgName.trim() || !canEditOrganization || saving) return;
        const session = captureWorkspaceSession();
        setSaving(true);
        setMessage(null);
        try {
            // Renaming an office also renames an existing Drive folder. Do
            // not assume an unopened integration editor means no folder.
            const { data, error } = await supabase.from('organizations').select('google_folder_id')
                .eq('id', currentOrg.id).single();
            if (session.aborted) return;
            if (error || !data) { setMessage({ type: 'error', text: '現在の事業所を確認できませんでした。' }); return; }
            await readActionResult(updateOrganizationName(currentOrg.id, orgName));
            if (session.aborted) return;
            if (data.google_folder_id) {
                const { data: { user } } = await supabase.auth.getUser();
                await readActionResult(callGasApi({
                    action: 'manage_org_folder',
                    organizationId: currentOrg.id,
                    orgName: orgName,
                    orgId: currentOrg.id,
                    userEmail: user?.email,
                    currentFolderId: data.google_folder_id
                }));
            }

            setMessage({ type: 'success', text: '更新しました' });
            refreshWorkspace();
        } catch (error) { 
            console.error(error); 
            setMessage({ type: 'error', text: '更新失敗' }); 
        } finally { 
            setSaving(false); 
        }
    };

    const handleConnectDrive = async () => {
        if (!currentOrg) return;
        setConnecting(true);
        setMessage(null);
        try {
            const { data: { user } } = await supabase.auth.getUser();
            
            const result = await readActionResult(callGasApi({
                action: 'manage_org_folder',
                organizationId: currentOrg.id,
                orgName: orgName,
                orgId: currentOrg.id,
                userEmail: user?.email,
                currentFolderId: googleFolderId
            })) as GasResponse;

            if (result.status === 'success' && result.folderId) {
                const newFolderId = result.folderId;
                await readActionResult(updateOrganizationDriveFolder(currentOrg.id, newFolderId));

                setGoogleFolderId(newFolderId);
                if (result.folderUrl) setDriveUrl(result.folderUrl);
                showToast('Googleドライブと連携しました');
            } else {
                throw new Error(result.message || 'Unknown error');
            }
        } catch (e) {
            console.error(e);
            setMessage({ type: 'error', text: 'Googleドライブとの連携に失敗しました。設定を確認するか、運用担当者にご相談ください。' });
        } finally {
            setConnecting(false);
        }
    };

    const handleDisconnectDrive = async () => {
        if (!(await confirm({ message: '連携を解除しますか？\n（Googleドライブ上のフォルダは削除されません。アプリからの参照のみ解除されます。）', confirmText: '解除する', confirmColor: 'warning' }))) return;
        if (!currentOrg) return;
        setConnecting(true);
        try {
            await readActionResult(updateOrganizationDriveFolder(currentOrg.id, null));
            setGoogleFolderId(null);
            showToast('連携を解除しました');
        } catch(e) { 
            console.error(e);
            showToast('解除に失敗しました', 'error');
        } finally {
            setConnecting(false);
        }
    };

    // OAuth認証によるカレンダー作成（Googleへ遷移）
    const handleConnectCalendar = async (mode: 'connect' | 'reauthorize' = 'connect') => {
        if (!currentOrg) return;
        setConnectingCal(true);
        try {
            const grant = await requestReauth('external_secret_change', {
                preferredMethod: 'google',
                next: `/app/settings?stepup=1&action=${mode === 'reauthorize' ? 'reauthorize_calendar' : 'connect_calendar'}&reauthOrg=${currentOrg.id}`,
                calendarAuthorization: () => readActionResult(getGoogleAuthUrlAction(currentOrg.id, mode)),
            });
            if (!grant) {
                setConnectingCal(false);
                return;
            }
            const url = await readActionResult(getGoogleAuthUrlAction(currentOrg.id, mode, grant.token));
            // Googleのログイン画面へリダイレクト
            window.location.href = url;
        } catch (e) {
            console.error(e);
            showToast('認証URLの取得に失敗しました', 'error');
            setConnectingCal(false);
        }
    };

    const handleDisconnectCalendar = async () => {
        if (!(await confirm({ message: 'カレンダーの連携を解除しますか？\n（作成されたカレンダー自体はGoogleに残り、トークンのみ破棄されます）', confirmText: '解除する', confirmColor: 'warning' }))) return;
        if (!currentOrg) return;
        try {
            const grant = await requestReauth('external_secret_change', {
                preferredMethod: 'google', next: `/app/settings?stepup=1&action=disconnect_calendar&reauthOrg=${currentOrg.id}`,
            });
            if (!grant) return;
            await readActionResult(disconnectGoogleCalendar(currentOrg.id, grant.token));
            setGoogleCalendarId(null);
            showToast('連携を解除しました');
        } catch(e) {
            console.error(e);
            showToast('解除に失敗しました', 'error');
        }
    };

    const {
        syncStatus, clearSyncStatus, refreshSyncStatus, repairingCal, resyncingCal,
        syncProgress, handleRepairCalendar, handleForceResyncCalendar,
    } = useSettingsCalendarSync({ organizationId: currentOrg?.id, canRepair: canRepairCalendarSync, showToast, confirm });

    useEffect(() => {
        let active = true;
        queueMicrotask(() => {
            if (!active) return;
            if (googleCalendarId && canRepairCalendarSync) void refreshSyncStatus();
            else clearSyncStatus();
        });
        return () => { active = false; };
        // Sync status follows connection/organization changes, not adapter function identities.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [googleCalendarId, canRepairCalendarSync, currentOrg?.id]);

    const handleDeleteOrg = async () => {
        if (!currentOrg || confirmInput !== currentOrg.name) return;
        try {
            setOpenDeleteDialog(false);
            const grant = await requestReauth('organization_delete', {
                next: `/app/settings?stepup=1&action=delete_org&reauthOrg=${currentOrg.id}`,
            });
            if (!grant) return;
            await readActionResult(deleteOrganization(currentOrg.id, grant.token));
            showToast('事業所を削除しました');
            window.location.href = '/setup';
        } catch (e: unknown) {
            console.error(e);
            const msg = getActionErrorMessage(e);
            showToast('削除失敗: ' + msg, 'error');
        }
    };

    const handleLeaveOrg = async () => {
        if (!currentOrg) return;
        try {
            await readActionResult(leaveOrganization(currentOrg.id));
            showToast('事業所から脱退しました');
            window.location.href = '/setup';
        } catch (e: unknown) { 
            const msg = getActionErrorMessage(e);
            showToast(msg, 'error'); 
        }
    };

    const returnDisabled = saving || connecting || connectingCal || repairingCal || resyncingCal;
    const googlePanel = googleRead === 'idle' ? <CircularProgress aria-label="Google連携を確認中" /> :
        googleRead === 'error' ? <Alert severity="error" action={<AppButton variant="text" onClick={() => setGoogleRead('idle')}>再試行</AppButton>}>
            Google連携の状態を確認できませんでした。
        </Alert> : <GoogleIntegrationSettings
            orgName={orgName}
            googleFolderId={googleFolderId}
            googleCalendarId={googleCalendarId}
            googleConnectionState={googleConnectionState}
            driveUrl={driveUrl}
            canManageIntegrations={canManageIntegrations}
            canRepairCalendarSync={canRepairCalendarSync}
            connecting={connecting}
            connectingCal={connectingCal}
            repairingCal={repairingCal}
            resyncingCal={resyncingCal}
            syncStatus={syncStatus}
            syncProgress={syncProgress}
            handleConnectDrive={handleConnectDrive}
            handleDisconnectDrive={handleDisconnectDrive}
            handleConnectCalendar={handleConnectCalendar}
            handleDisconnectCalendar={handleDisconnectCalendar}
            handleRepairCalendar={handleRepairCalendar}
            handleForceResyncCalendar={handleForceResyncCalendar}
        />;
    const aiPanel = <Stack spacing={2} sx={{ containerType: 'inline-size' }}>
        <Typography color="text.secondary" variant="body2" sx={{ maxWidth: '56rem' }}>この事業所でAIアプリに許可する機能を設定します。有効化前に、契約・データの取扱条件・利用者への説明をご確認ください。</Typography>
        <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" sx={{ '@container (min-width: 50rem)': { display: 'none' } }}>
            <Typography>{mcpControls.find(item => item.id === integration)?.label}</Typography>
            <AppButton id="ai-feature-toggle" variant="text" aria-expanded={showIntegrationList} aria-controls="ai-feature-menu"
                onClick={() => setShowIntegrationList(open => !open)}>{showIntegrationList ? '機能の一覧を閉じる' : '設定する機能を変更'}</AppButton>
        </Stack>
        <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2, alignItems: 'start',
            '@container (min-width: 50rem)': { gridTemplateColumns: '13rem minmax(0, 1fr)' } }}>
            <Box component="nav" id="ai-feature-menu" aria-label="AI連携の機能" sx={{ minWidth: 0,
                display: showIntegrationList ? 'block' : 'none', borderColor: 'divider',
                '@container (min-width: 50rem)': { display: 'block', borderRight: 1, pr: 1 } }}>
                {(['記録', '利用者・職員', 'シフト', '統計'] as const).map(group => <Box key={group} component="section" sx={{ mb: 1 }}>
                    <Typography component="h3" variant="body2" color="text.secondary" sx={{ px: 1.5, fontWeight: 500, mb: 0.5 }}>{group}</Typography>
                    <List disablePadding>
                        {mcpControls.filter(item => item.group === group).map(item => <ListItemButton key={item.id}
                            component="button" type="button" selected={integration === item.id} aria-current={integration === item.id ? 'true' : undefined}
                            onClick={() => {
                                selectTab('ai', item.id);
                                if (showIntegrationList) document.getElementById('ai-feature-toggle')?.focus();
                            }} sx={{ width: '100%', textAlign: 'left', minHeight: 48, minWidth: 0, borderRadius: '999px' }}>
                            <ListItemText primary={item.label} />
                        </ListItemButton>)}
                    </List>
                </Box>)}
            </Box>
            <Box sx={{ minWidth: 0, maxWidth: '56rem' }}>
                <Box component="details" sx={{ mb: 1 }}>
                    <Typography component="summary" color="primary.main" sx={{ cursor: 'pointer', py: 1, overflowWrap: 'anywhere' }}>外部AIの利用条件と事業所の責任</Typography>
                    <Typography color="text.secondary" variant="body2" sx={{ py: 1 }}>
                        外部AIサービスの選定・契約とデータの処理・保存・削除・二次利用、利用者への説明や必要な同意は、利用事業所が確認してから各機能を有効にしてください。CareRecordは連携の認証・認可、事業所間の分離、機能別の停止、変更時の本人確認および監査を担います。事業所による確認はCareRecord自身の法令・契約上の義務を免除するものではありません。
                    </Typography>
                </Box>
                {mcpControls.map(({ id, Form }) => openedIntegrations.includes(id) &&
                    <Box key={id} hidden={integration !== id}><Form organizationId={currentOrg.id} /></Box>)}
            </Box>
        </Box>
    </Stack>;

    return (
        <PageLayout>
            <InnerPageHeader title="事業所設定" titleComponent="h1" actions={canOpenSpecialist &&
                <AppButton component={Link} variant="text" href={specialistHref} disabled={returnDisabled}>勤怠・給与設定</AppButton>} />
            <PageBody maxWidth={false}>
                <Stack direction="row" useFlexGap gap={1} flexWrap="wrap">
                    {canReturnToExport && (
                        <AppButton intent="secondary" variant="text"
                            disabled={returnDisabled}
                            onClick={returnToExport}>
                            帳票・出力に戻る
                        </AppButton>
                    )}
                    {shiftQuery && (
                        <AppButton intent="secondary" variant="text" disabled={returnDisabled}
                            onClick={() => router.replace(`/app/shifts/manage?${shiftQuery}`)}>
                            シフト管理に戻る
                        </AppButton>
                    )}
                </Stack>
                {canReturnToExport && exportToken !== null && failedExportReturn === exportToken &&
                    <Alert severity="warning">元の帳票の検索条件を復元できませんでした。元の帳票画面から出力先の設定を開き直してください。</Alert>}
                <SettingsSearch tabs={tabs} integrations={mcpControls} owner={owner}
                    canManagePayroll={canManagePayroll} canManageStaff={canManageStaff} canManageAccounts={canManageAccounts}
                    canManageWork={canManageWork} canOpenPayrollSettings={canOpenPayrollSettings} specialistReturn={returnQuery}
                    staff={canManageWork && canManageStaff ? staffOptions : null} staffLoading={staffLoading} staffError={staffError} navigationDisabled={returnDisabled}
                    onSelect={selectTab} onReadWork={readStaffOptions} />
                <Tabs value={active} onChange={(_, value: Area) => selectTab(value)} variant="scrollable"
                    allowScrollButtonsMobile aria-label="事業所設定" sx={{ borderBottom: 1, borderColor: 'divider', mb: 2 }}>
                    {tabs.map(area => <Tab key={area.id} value={area.id} id={'tab-' + area.id}
                        aria-controls={'settings-' + area.id} label={area.label} />)}
                </Tabs>
                {legacyAttendance && !canManageWork && !access.loading && !access.error && <Alert severity="info">
                    指定された勤務規則は現在の権限では編集できません。設定の担当者に確認してください。
                </Alert>}
                {access.error != null && <Alert severity="warning" action={<AppButton variant="text" onClick={access.refetch}>再試行</AppButton>}>
                    勤怠設定の担当範囲を確認できませんでした。
                </Alert>}
                {message && <Alert severity={message.type} sx={{ mb: 2 }}>{message.text}</Alert>}
                {tabs.map(({ id }) => <Box key={id} role="tabpanel" hidden={active !== id}
                    id={'settings-' + id} aria-labelledby={'tab-' + id} sx={{ minWidth: 0, maxWidth: id === 'ai' ? 'none' : '62rem' }}>
                    {opened.includes(id) && <>
                        {id === 'basic' && <OrganizationBasics orgName={orgName} setOrgName={setOrgName}
                            canEditOrganization={canEditOrganization} saving={saving} handleSave={handleSave} />}
                        {id === 'google' && canManageIntegrations && googlePanel}
                        {id === 'ai' && canManageIntegrations && aiPanel}
                        {id === 'rules' && (sections.error ? <Alert severity="error"
                            action={<AppButton variant="text" onClick={sections.refetch}>再試行</AppButton>}>
                            {getActionErrorMessage(sections.error, '記録・統計の設定を確認できませんでした。')}
                        </Alert> : !sections.data ? <CircularProgress aria-label="記録・統計の設定を読み込み中" /> :
                            <Stack spacing={3}>
                                <Box>
                                    <Typography variant="h6" component="h2" gutterBottom>サービス種別</Typography>
                                    <ServiceTypeSettings orgId={currentOrg.id} initialServiceTypes={sections.data.serviceTypes} />
                                </Box>
                                <Box>
                                    <Typography variant="h6" component="h2" gutterBottom>スタッフの勤務上の役割</Typography>
                                    <StaffRoleSettings orgId={currentOrg.id} initialStaffRoles={sections.data.staffRoles} />
                                </Box>
                                <Box>
                                    <Typography variant="h6" component="h2" gutterBottom>労働時間ルール（参考集計）</Typography>
                                    <Typography color="text.secondary" variant="body2" mb={2}>
                                        統計・予実管理の深夜・時間外割増に使います。正式な勤務規則や確定済みの給与には反映されません。
                                    </Typography>
                                    <LaborPremiumSettings orgId={currentOrg.id} initialLaborPremiumTypes={sections.data.laborPremiumTypes} />
                                </Box>
                            </Stack>)}
                        {id === 'danger' && <OrganizationDangerSettings canDeleteOrganization={canDeleteOrganization}
                            onLeave={() => setOpenLeaveDialog(true)} onDelete={() => { setConfirmInput(''); setOpenDeleteDialog(true); }} />}
                    </>}
                </Box>)}
            </PageBody>

            {reauthDialog}
            <AppDialog
                open={openDeleteDialog}
                onClose={() => setOpenDeleteDialog(false)}
                title="事業所の削除申請"
                dividers={false}
                actions={<>
                    <AppButton variant="text" intent="secondary" onClick={() => setOpenDeleteDialog(false)}>キャンセル</AppButton>
                    <AppButton onClick={handleDeleteOrg} intent="danger" disabled={confirmInput !== currentOrg.name}>
                        本人確認して削除実行
                    </AppButton>
                </>}
            >
                    <Typography color="error" sx={{ mb: 2 }}>
                        削除保留状態にします。重要操作のため再認証します。<br/>
                        確認のため、事業所名 <b>{currentOrg.name}</b> を入力してください。
                    </Typography>
                    <AppTextField
                        fullWidth
                        size="small"
                        value={confirmInput}
                        onChange={e => setConfirmInput(e.target.value)}
                        placeholder={currentOrg.name}
                    />
            </AppDialog>

            <AppDialog open={openLeaveDialog} onClose={() => setOpenLeaveDialog(false)} title="脱退の確認" dividers={false} actions={<><AppButton variant="text" intent="secondary" onClick={() => setOpenLeaveDialog(false)}>キャンセル</AppButton><AppButton onClick={handleLeaveOrg} intent="warning">脱退する</AppButton></>}>
                    <Typography>
                        本当にこの事業所から脱退しますか？<br/>
                        オーナー権限を持っている場合は、事前に他のメンバーへ権限を譲渡する必要があります。
                    </Typography>
            </AppDialog>
        </PageLayout>
    );
}

// メインのエクスポート（Suspenseでラップ）
export default function SettingsPage() {
    const { currentOrg, loading, workspaceSelectionPending, userId } = useWorkspace();
    if (loading || !currentOrg || workspaceSelectionPending) return <Box p={5} textAlign="center"><CircularProgress /></Box>;
    if (!Object.values(currentOrg.effectivePermissions.management).some(Boolean)) {
        return <Alert severity="warning">事業所設定を表示できません。</Alert>;
    }
    return (
        <Suspense fallback={<Box p={5} textAlign="center"><CircularProgress /></Box>}>
            <SettingsContent currentOrg={currentOrg}
                key={JSON.stringify([userId, currentOrg.id, currentOrg.role, currentOrg.effectivePermissions])} />
        </Suspense>
    );
}
