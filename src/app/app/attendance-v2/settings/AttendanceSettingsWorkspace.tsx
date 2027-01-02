'use client';

import { useCallback, useContext, useState } from 'react';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import { useSearchParams } from 'next/navigation';
import { z } from 'zod';
import { AppButton, PageBody, PageHeader, PageLayout } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { useWorkspace } from '@/context/WorkspaceContext';
import { AttendanceSettingsPanel } from '@/features/attendance/AttendanceSettingsPanel';
import { OfficeChanged, useAttendancePermission } from '@/features/attendance/AttendanceNavigation';
import { attendanceNavigation, destinations } from '@/features/attendance/navigation';
import { sourceReturnHref } from '@/features/attendance/work/sourceLocation';
import { payrollHref, payrollLocation } from '@/features/attendance/payroll/location';
import { currentMonth, validMonth } from '@/features/attendance/payroll/presentation';
import { getPayrollSettingsBlockers } from '@/app/actions/normalPayroll';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import { readActionResult } from '@/utils/actionResult';
import { renderQueryError, usePayrollWorkspace } from '@/features/attendance/payroll/workspace';
import { checkManagementPermission } from '@/utils/permissions';
import { WorkSettingsEditor } from './work/WorkSettingsEditor';
import { PayrollSettingsPage } from './payroll/PayrollSettingsPage';

type Pane = 'office' | 'rules' | 'individual' | 'payroll';
type Selection = Pane | 'menu';
type PayrollTarget = { staff?: string; month?: string; contract?: string };
type Props = {
  org: string;
  canWork: boolean;
  canPayroll: boolean;
  owner: boolean;
  initialPane?: Selection;
  payrollTarget?: PayrollTarget;
  onStaffLoaded?: (staff: { id: string; name: string }[] | null) => void;
  persistChoice?: boolean;
  ruleDate?: string;
  targetStaff?: string;
  canAccounts?: boolean;
  showBlockers?: boolean;
};

type Entry = { label: string; description: string; pane: Pane } | { label: string; description: string; href: string };

function SettingsChoice({ entry, select }: { entry: Entry; select: (pane: Pane) => void }) {
  return <Box component="li" sx={{ listStyle: 'none', borderBottom: 1, borderColor: 'divider' }}>
    <AppButton fullWidth variant="text" intent="secondary" aria-label={entry.label}
      {...('pane' in entry ? { onClick: () => select(entry.pane) } : { href: entry.href })}
      sx={{ justifyContent: 'space-between', textAlign: 'left', borderRadius: 0, color: 'text.primary', minHeight: 64, px: 1.5, py: 1.25, whiteSpace: 'normal' }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography component="span" display="block" fontWeight={500}>{entry.label}</Typography>
        <Typography component="span" display="block" color="text.secondary" variant="body2">{entry.description}</Typography>
      </Box>
      <ChevronRightIcon color="action" sx={{ flexShrink: 0 }} />
    </AppButton>
  </Box>;
}

function SettingsBlockers({ org, month }: { org: string; month: string }) {
  const load = useCallback(() => readActionResult(getPayrollSettingsBlockers(org, month)), [org, month]);
  const query = useRecordQuery({ organizationId: org, queryKey: 'payroll-settings-blockers-' + month,
    empty: null, load, onError: renderQueryError });
  if (query.loading) return null;
  if (query.error) return <Typography variant="body2" color="text.secondary" role="status">
    当月分の給与設定の確認事項を取得できませんでした。
  </Typography>;
  if (!query.data?.length) return null;
  return <Box component="section">
    <Typography component="h2" fontWeight={500} sx={{ mb: 1 }}>給与設定の確認事項（{month}締め）</Typography>
    <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>給与一覧で設定の確認が必要な項目です。</Typography>
    <Stack component="ul" sx={{ p: 0, m: 0, listStyle: 'none', borderTop: 1, borderColor: 'divider' }}>
      {query.data.slice(0, 3).map((item, i) => <Box component="li" key={item.href + i}
        sx={{ borderBottom: 1, borderColor: 'divider', py: 1, px: 1.5 }}>
        <Typography fontWeight={500}>{item.name}　{item.period}</Typography>
        <Typography variant="body2">{item.reason}</Typography>
        <AppButton variant="text" href={item.href}>確認する</AppButton>
      </Box>)}
    </Stack>
    {query.data.length > 3 &&
      <AppButton variant="text" href={payrollHref({ month, staff: 'all', filter: 'all', page: 0, status: 'prepare' })}>
        ほかの確認事項を給与管理で見る
      </AppButton>}
  </Box>;
}

// One editor per responsibility, shared with the ordinary office settings and
// specialist routes. The settings landing never mounts unselected editors.
// Explicit specialist links still open the exact authorised editor directly.
export function AttendanceSettingsPanels({
  org, canWork, canPayroll, owner, initialPane, payrollTarget, onStaffLoaded, persistChoice, ruleDate, targetStaff, canAccounts, showBlockers,
}: Props) {
  const changed = useContext(OfficeChanged);
  const payrollWorkspace = usePayrollWorkspace();
  const allowed: Pane[] = [
    ...(owner ? ['office' as const] : []),
    ...(canWork ? ['rules' as const, 'individual' as const] : []),
    ...(canPayroll ? ['payroll' as const] : []),
  ];
  const [pane, setPane] = useState<Selection>(initialPane ?? 'menu');
  const [requestedPane, setRequestedPane] = useState(initialPane);
  if (requestedPane !== initialPane) {
    setRequestedPane(initialPane);
    setPane(initialPane ?? 'menu');
  }
  const active = pane === 'menu' || allowed.includes(pane) ? pane : 'menu';
  const denied = active === 'menu' && initialPane && initialPane !== 'menu' && !allowed.includes(initialPane);
  const [visited, setVisited] = useState<Pane[]>(active === 'menu' ? [] : [active]);
  const hasVisited = (id: Pane) => active === id || visited.includes(id);
  const workActive = active === 'rules' || active === 'individual';
  const [workSection, setWorkSection] = useState<'rules' | 'individual'>(active === 'individual' ? 'individual' : 'rules');
  if (workActive && active !== workSection) setWorkSection(active);
  if (active !== 'menu' && !visited.includes(active)) setVisited([...visited, active]);

  function select(id: Selection) {
    if (id !== 'menu' && !allowed.includes(id)) return;
    setPane(id);
    if (id !== 'menu') setVisited(items => items.includes(id) ? items : [...items, id]);
    if (persistChoice) {
      const url = new URL(window.location.href);
      url.searchParams.set('settingsPane', id);
      window.history.replaceState(null, '', url.pathname + url.search);
    }
  }
  const groups: { title: string; entries: Entry[] }[] = [
    { title: '事業所全体', entries: [
      ...(owner ? [{ pane: 'office' as const, label: '運用', description: '勤怠・給与の利用、承認方式、雇用主' }] : []),
      ...(canWork ? [{ pane: 'rules' as const, label: '勤務規則', description: '労働時間・休日・適用規則' }] : []),
    ] },
    { title: '職員ごと', entries: [
      ...(canPayroll ? [{ pane: 'payroll' as const, label: '給与条件', description: '雇用契約・締日・賃金・手当' }] : []),
      ...(owner ? [{ href: '/app/staff/attendance', label: '所属・在籍', description: '職員の所属・在籍期間、勤怠・給与の対象' }] : []),
      ...(canWork ? [{ pane: 'individual' as const, label: '休日・休暇・上限', description: '日付別休日と職員ごとの勤務条件' }] : []),
    ] },
    { title: 'アカウントごと', entries: [
      ...(canAccounts || owner ? [{ href: '/app/accounts', label: '本人との紐付け・ロール', description: 'アカウントの利用状態と職員との関係' }] : []),
      ...(owner ? [{ href: '/app/accounts/attendance', label: '勤怠・給与の担当権限', description: '担当範囲を確認・変更' }] : []),
    ] },
  ];
  if (!groups.some(group => group.entries.length)) return <Alert severity="info">現在の権限で編集できる勤怠・給与設定はありません。</Alert>;
  return <Stack spacing={2} sx={{ minWidth: 0 }}>
    {denied && <Typography color="text.secondary" role="status">指定された設定は現在の権限では編集できません。設定の担当者に確認してください。</Typography>}
    {active === 'menu' ? <Stack spacing={3}>
      {showBlockers && canPayroll && payrollWorkspace?.org === org &&
        <SettingsBlockers key={payrollWorkspace.key} org={org} month={currentMonth()} />}
      {groups.filter(group => group.entries.length).map(group => <Box component="section" key={group.title}>
        <Typography component="h2" color="text.secondary" variant="body2" sx={{ mb: 1 }}>{group.title}</Typography>
        <Box component="ul" sx={{ m: 0, p: 0, borderTop: 1, borderColor: 'divider' }}>
          {group.entries.map(entry => <SettingsChoice key={entry.label} entry={entry} select={select} />)}
        </Box>
      </Box>)}
    </Stack> : <Stack alignItems="flex-start">
      <AppButton variant="text" startIcon={<ChevronLeftIcon />} onClick={() => select('menu')}>設定へ戻る</AppButton>
    </Stack>}
    {owner && <Box hidden={active !== 'office'} sx={{ '&[hidden]': { display: 'none' } }}>
      {hasVisited('office') && <Stack spacing={2}>
        <AttendanceSettingsPanel key={org} section="office" organizationId={org} onOfficeChanged={changed} />
        <Stack direction="row" flexWrap="wrap" useFlexGap gap={1}>
          <AppButton variant="text" href="/app/staff/attendance">職員の所属・在籍を確認</AppButton>
          <AppButton variant="text" href="/app/accounts/attendance">担当範囲を設定</AppButton>
        </Stack>
      </Stack>}
    </Box>}
    {canWork && <Box hidden={!workActive} sx={{ '&[hidden]': { display: 'none' } }}>
      {(hasVisited('rules') || hasVisited('individual')) &&
        <WorkSettingsEditor key={JSON.stringify([org, ruleDate, targetStaff])} org={org} section={workSection} onStaffLoaded={onStaffLoaded}
          ruleDate={ruleDate} targetStaff={targetStaff} onOpenIndividual={() => select('individual')} />}
    </Box>}
    {canPayroll && <Box hidden={active !== 'payroll'} sx={{ '&[hidden]': { display: 'none' } }}>
      {hasVisited('payroll') && <PayrollSettingsPage {...payrollTarget} inSettings />}
    </Box>}
  </Stack>;
}

export function AttendanceSettingsWorkspace({ initialPane, payrollTarget }: {
  initialPane?: Selection; payrollTarget?: PayrollTarget;
}) {
  const a = useAttendancePermission();
  const { currentOrg } = useWorkspace();
  const params = useSearchParams();
  if (!currentOrg) return null;
  const requested = params.get('settingsPane');
  const fromUrl = (['menu', 'office', 'rules', 'individual', 'payroll'] as const).find(id => id === requested);
  const ruleDateKey = params.has('ruleDate') ? 'ruleDate' : 'day';
  const date = params.getAll(ruleDateKey).length === 1 ? params.get(ruleDateKey) : null;
  const ruleDate = z.iso.date().safeParse(date).success && date ? date : undefined;
  const id = params.getAll('staff').length === 1 ? params.get('staff') : null;
  const targetStaff = z.uuid().safeParse(id).success && id ? id : params.has('staff') ? 'invalid' : undefined;
  const paths = attendanceNavigation(a).paths;
  const workBack = params.get('fromWork') === 'work' && paths.has(destinations.work) ? sourceReturnHref(params) : null;
  const salaryBack = params.getAll('payrollMonth').length === 1 && validMonth(params.get('payrollMonth') ?? undefined)
    && paths.has(destinations.payroll) ? payrollHref(payrollLocation(params)) : null;
  const back = workBack || ((fromUrl ?? initialPane) !== 'payroll' ? salaryBack : null);
  return <PageLayout><PageBody maxWidth="md">
    <PageHeader title="勤怠・給与設定" description={currentOrg.name} actions={back ?
      <AppButton variant="text" href={back}>{workBack ? '勤務実績に戻る' : '給与管理に戻る'}</AppButton> : undefined} />
    <AttendanceSettingsPanels key={currentOrg.id} org={currentOrg.id} owner={a.owner}
      canWork={a.work_settings} canPayroll={a.payroll_manage || a.any_payroll_manage}
      initialPane={fromUrl ?? initialPane} payrollTarget={payrollTarget} canAccounts={!!currentOrg.effectivePermissions && checkManagementPermission(currentOrg.effectivePermissions, 'accounts')} persistChoice ruleDate={ruleDate} targetStaff={targetStaff} showBlockers />
  </PageBody></PageLayout>;
}
