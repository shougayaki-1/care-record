'use client';

import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { getAttendanceAccess } from '@/app/actions/attendanceSettings';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { AppButton, PageBody, PageHeader, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, LinearProgress, Stack, Typography } from '@/components/ui/mui';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useFetchData } from '@/hooks/useFetchData';
import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';
import { attendanceNavigation, destinations, home, listLocation } from './navigation';
import { OwnClosureHistory } from './OwnClosureHistory';
import type { AttendanceAccess } from './settings';

const Permission = createContext<AttendanceAccess | null>(null);
export const OfficeChanged = createContext<(enabled: boolean, manualApproval: boolean) => void>(() => {});

export function useAttendancePermission() {
  const current = useContext(Permission);
  if (!current) throw new Error('Attendance workspace required');
  return current;
}

function WorkspaceNavigation({ organizationId, children }: { organizationId: string; children: ReactNode }) {
  const path = usePathname();
  const params = useSearchParams();
  const [lists, setLists] = useState<Record<string, string>>({});
  const location = listLocation(path, params);
  if (location && lists[path] !== location) setLists({ ...lists, [path]: location });
  return <AuthorizedArea key={path} path={path} organizationId={organizationId} lists={lists}>
    {children}
  </AuthorizedArea>;
}

function AuthorizedArea({ path, organizationId, lists, children }: {
  path: string; organizationId: string; lists: Record<string, string>; children: ReactNode;
}) {
  const { data, loading, error, refetch, setData } = useFetchData<AttendanceAccess | null>(
    () => readActionResult(getAttendanceAccess(organizationId)), null, true, undefined, organizationId,
  );
  // Returning to a cached page must not restore the previous user's links.
  // Routine changes use the server's permissions, never the selected tab.
  useEffect(() => {
    let generation = 0;
    function resumed() {
      if (document.visibilityState !== 'visible') return;
      const request = ++generation;
      void readActionResult(getAttendanceAccess(organizationId)).then(result => {
        if (generation === request) setData(result);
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
  }, [organizationId, refetch, setData]);
  if (loading) return <LinearProgress aria-label="利用できる業務を確認中" />;
  if (error || !data) return <Alert severity="error" action={needsActionRecovery(error) ? <RecoveryLogoutButton /> :
    <AppButton variant="text" onClick={() => void refetch()}>再試行</AppButton>}>
    {getActionErrorMessage(error, '事業所と権限を確認できませんでした。')}
  </Alert>;
  const { paths, tabs } = attendanceNavigation(data);
  return <Permission.Provider value={data}>
    <OfficeChanged.Provider value={(enabled, manualApproval) =>
      setData(current => current && { ...current, enabled, manualApproval })}>
    <Stack sx={{ minWidth: 0, minHeight: 0, height: '100%', width: '100%' }}>
      {tabs.length > 0 && <Box component="nav" aria-label="勤怠・給与のメニュー"
        sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, p: 1, bgcolor: 'background.paper',
          borderBottom: 1, borderColor: 'divider', flexShrink: 0 }}>
        {tabs.map(tab => {
          const active = path === tab.href || path.startsWith(tab.href + '/');
          return <AppButton LinkComponent={Link} key={tab.href} href={lists[tab.href] ?? tab.href}
            aria-current={active ? 'page' : undefined} variant={active ? 'contained' : 'text'}
            sx={{ minHeight: 44, flex: { xs: '1 0 45%', sm: '0 1 auto' } }}>
            {tab.label}
          </AppButton>;
        })}
      </Box>}
      {!data.enabled && <Alert severity="info">
        勤怠・給与の更新は停止中です。過去の履歴は引き続き確認できます。
      </Alert>}
      <Box sx={{ minHeight: 0, flexGrow: 1, overflow: 'auto' }}>
        {paths.has(path) ? children : <Alert severity="warning">現在の事業所ではこの業務を利用できません。</Alert>}
      </Box>
    </Stack>
    </OfficeChanged.Provider>
  </Permission.Provider>;
}

export function AttendanceLayout({ children }: { children: ReactNode }) {
  const { currentOrg, loading, userId } = useWorkspace();
  if (loading) return <LinearProgress />;
  if (!currentOrg || !userId) return <Alert severity="info">事業所を選択してください。</Alert>;
  return <WorkspaceNavigation key={[currentOrg.id, userId, currentOrg.role].join('/')} organizationId={currentOrg.id}>{children}</WorkspaceNavigation>;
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

export function MyAttendance() {
  const { enabled, staffId } = useAttendancePermission();
  const history = <OwnClosureHistory key={staffId} />;
  return <PageLayout>
    <PageBody maxWidth="md">
      <PageHeader title="マイ勤怠" />
      <Stack spacing={2}>
        {!enabled && history}
        <SectionCard>
          <Stack spacing={2}>
            <Typography component="h2" variant="h6">勤務と申請</Typography>
            <Typography color="text.secondary">反映された勤務を確認し、不足の補完や訂正、休暇の申請を行います。</Typography>
            <AppButton LinkComponent={Link} href={destinations.personal}>自分の勤務</AppButton>
            <AppButton LinkComponent={Link} href="/app/shifts/my" variant="outlined">勤務予定を確認</AppButton>
          </Stack>
        </SectionCard>
        <SectionCard>
          <Stack spacing={2}>
            <Typography component="h2" variant="h6">給与</Typography>
            <Typography color="text.secondary">公開された給与明細と、訂正があった場合の差額を確認できます。</Typography>
            <AppButton LinkComponent={Link} variant="outlined" href={destinations.statements}>自分の給与明細</AppButton>
            <AppButton LinkComponent={Link} variant="text" href={destinations.connector}>外部連携の確認・停止</AppButton>
          </Stack>
        </SectionCard>
        {enabled && history}
      </Stack>
    </PageBody>
  </PageLayout>;
}
