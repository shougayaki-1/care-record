'use client';

import Link from 'next/link';
import { designTokens } from '@/theme';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { getAttendanceAccess } from '@/app/actions/attendanceSettings';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { AppButton, PageBody, PageHeader, SectionCard, revealCurrentLink } from '@/components/ui';
import { Alert, Box, LinearProgress, Stack, Typography } from '@/components/ui/mui';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useFetchData } from '@/hooks/useFetchData';
import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';
import { attendanceNavigation, destinations, home, listLocation, personalStatementMonth } from './navigation';
import type { AttendanceAccess } from './settings';

const Permission = createContext<AttendanceAccess | null>(null);
export const OfficeChanged = createContext<(enabled: boolean, manualApproval: boolean) => void>(() => {});

export function useAttendancePermission() {
  const current = useContext(Permission);
  if (!current) throw new Error('Attendance workspace required');
  return current;
}

type Access = AttendanceAccess & { publishedTotal?: boolean };
type NavigationState = {
  data: Access | null;
  lists: Record<string, string>;
  loading: boolean;
  error: unknown;
  refetch: () => Promise<void>;
};
const Menu = createContext<NavigationState | null>(null);

export function useAttendanceMenu() {
  const menu = useContext(Menu);
  if (menu?.error) return { failed: true, allStaffAttendance: false, paths: new Set<string>(), lists: {} as Record<string, string> };
  return menu && !menu.loading && !menu.error && menu.data
    ? { failed: false, allStaffAttendance: menu.data.attendance === true, ...attendanceNavigation(menu.data), lists: menu.lists } : null;
}

// One existing scope check for the visible menu. Never infer personal or delegated
// access from a management role. Opening an attendance route always checks again.
export function AttendanceMenuScope({ children, visible }: { children: ReactNode; visible: boolean }) {
  const { currentOrg, userId, loading, workspaceSelectionPending } = useWorkspace();
  const org = !loading && !workspaceSelectionPending && userId ? currentOrg?.id : undefined;
  return <WorkspaceNavigation key={JSON.stringify([userId, currentOrg?.id, currentOrg?.role, currentOrg?.effectivePermissions])}
    organizationId={org} visible={visible}>{children}</WorkspaceNavigation>;
}

function WorkspaceNavigation({ organizationId, visible, children }: {
  organizationId?: string; visible: boolean; children: ReactNode;
}) {
  const path = usePathname();
  const params = useSearchParams();
  // Statistics has a direct, permission-gated link to formal attendance.
  // Its permission check must not depend on opening the mobile navigation.
  const area = path === home || path.startsWith(home + '/') || path === '/app/statistics' ? path : '';
  const [seen, setSeen] = useState(visible);
  if (visible && !seen) setSeen(true);
  const enabled = Boolean(organizationId && (area || visible || seen));
  const scope = JSON.stringify([organizationId, area]);
  const { data: result, loading, error, refetch, setData } = useFetchData<{ scope: string; access: Access } | null>(
    async () => ({ scope, access: await readActionResult(getAttendanceAccess(organizationId!)) }),
    null, enabled, undefined, scope,
  );
  const data = enabled && result?.scope === scope ? result.access : null;
  const [lists, setLists] = useState<Record<string, string>>({});
  const key = path === destinations.personal || path === destinations.statements ? destinations.self : path;
  const parameters = new URLSearchParams(params);
  if (path === destinations.statements) {
    const month = personalStatementMonth(params, true);
    if (month !== undefined) parameters.set('statementMonth', month);
    else parameters.delete('statementMonth');
  }
  const location = data && attendanceNavigation(data).paths.has(path) ? listLocation(key, parameters) : null;
  if (location && lists[key] !== location) setLists({ ...lists, [key]: location });

  useEffect(() => {
    if (!enabled || !organizationId || (!area && !visible)) return;
    let generation = 0;
    function resumed() {
      if (document.visibilityState !== 'visible') return;
      if (!data || loading || error) { void refetch(); return; }
      const request = ++generation;
      void readActionResult(getAttendanceAccess(organizationId!)).then(access => {
        if (generation === request) setData({ scope, access });
      }, () => {
        if (generation === request) void refetch();
      });
    }
    function restored(event: PageTransitionEvent) { if (event.persisted) void refetch(); }
    document.addEventListener('visibilitychange', resumed);
    window.addEventListener('pageshow', restored);
    return () => {
      generation++;
      document.removeEventListener('visibilitychange', resumed);
      window.removeEventListener('pageshow', restored);
    };
  }, [area, data, enabled, error, loading, organizationId, scope, visible, refetch, setData]);
  return <Menu.Provider value={{ data, loading: loading || (!data && !error), error, refetch, lists }}>
    <OfficeChanged.Provider value={(active, manualApproval) => setData(current => current && {
      ...current, access: { ...current.access, enabled: active, manualApproval },
    })}>
      {children}
    </OfficeChanged.Provider>
  </Menu.Provider>;
}

export function AttendanceLayout({ children }: { children: ReactNode }) {
  const { currentOrg, loading: loadingOrg, userId } = useWorkspace();
  const path = usePathname();
  const menu = useContext(Menu);
  if (loadingOrg) return <LinearProgress />;
  if (!currentOrg || !userId) return <Alert severity="info">事業所を選択してください。</Alert>;
  if (!menu || menu.loading) return <LinearProgress aria-label="利用できる業務を確認中" />;
  const { data, error, refetch, lists } = menu;
  if (error || !data) return <Alert severity="error" action={needsActionRecovery(error) ? <RecoveryLogoutButton /> :
    <AppButton variant="text" onClick={() => void refetch()}>再試行</AppButton>}>
    {getActionErrorMessage(error, '事業所と権限を確認できませんでした。')}
  </Alert>;
  const { paths, tabs } = attendanceNavigation(data);
  // Access to a personal day depends on the linked employee, not on
  // management grants. Losing own access unmounts it via paths.has below.
  const personal = path === destinations.self || path === destinations.personal || path === destinations.statements;
  return <Permission.Provider value={data}>
    <Stack sx={{ minWidth: 0, minHeight: 0, height: '100%', width: '100%', bgcolor: 'background.paper' }}>
      {tabs.length > 0 && <Box component="nav" aria-label="勤怠・給与のメニュー"
        sx={{ display: { xs: 'flex', md: 'none' }, overflowX: 'auto', gap: 0.5, px: 1.5, py: 0.75,
          borderBottom: 1, borderColor: 'divider', flexShrink: 0 }}>
        {tabs.map(tab => {
          const active = path === tab.href || path.startsWith(tab.href + '/');
          return <Box component={Link} key={tab.href} ref={active ? revealCurrentLink : undefined} href={lists[tab.href] ?? tab.href}
            aria-current={active ? 'page' : undefined}
            sx={{
              flexShrink: 0, whiteSpace: 'nowrap', minHeight: designTokens.touch.button, px: 1.5,
              display: 'inline-flex', alignItems: 'center', fontWeight: 500, fontSize: '0.875rem',
              textDecoration: 'none', borderBottom: '3px solid', borderColor: active ? 'primary.main' : 'transparent',
              color: active ? 'primary.main' : 'text.secondary', '&:hover': { bgcolor: 'action.hover' },
            }}>
            {tab.label}
          </Box>;
        })}
      </Box>}
      {!data.enabled && <Alert severity="info">
        勤怠・給与の更新は停止中です。過去の履歴は引き続き確認できます。
      </Alert>}
      <Box key={JSON.stringify(personal ? [path, data.staffId] : [path, data.staffId, data.own, data.any_attendance, data.any_internal_approve,
        data.attendance, data.internal_approve, data.payroll_manage, data.any_payroll_manage, data.payroll_read, data.any_payroll_read])}
        sx={{ minHeight: 0, flexGrow: 1, overflow: 'auto' }}>
        {paths.has(path) ? children : <Alert severity="warning">現在の事業所ではこの業務を利用できません。</Alert>}
      </Box>
    </Stack>
  </Permission.Provider>;
}

export function AttendanceEntry() {
  const permissions = useAttendancePermission();
  const landing = !permissions.enabled && permissions.own && permissions.staffId
    ? destinations.self : attendanceNavigation(permissions).landing;
  const router = useRouter();
  useEffect(() => {
    if (landing && landing !== home) router.replace(landing);
  }, [landing, router]);
  if (landing) return <LinearProgress aria-label="業務を開いています" />;
  return <PageBody maxWidth="sm">
    <PageHeader title="勤怠・給与" />
    <SectionCard>
      <Stack spacing={2}>
        <Typography>勤務を表示できません。事業所の管理者にスタッフ名簿とアカウントの紐付けをご確認ください。</Typography>
        <AppButton variant="outlined" href="/attendance-v2/former">退職後の給与明細を確認</AppButton>
      </Stack>
    </SectionCard>
  </PageBody>;
}
