'use client';

import { useCallback, useContext, useEffect, useRef, useState, type MouseEvent } from 'react';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import { useRouter, useSearchParams } from 'next/navigation';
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
import { readActionResult } from '@/utils/actionResult';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { completeReportExportSettingsReturn, reportExportSettingsToken } from '@/utils/reportExportSettingsReturn';
import { usePayrollWorkspace } from '@/features/attendance/payroll/workspace';
import { checkManagementPermission } from '@/utils/permissions';
import { shiftReturnQuery } from '@/features/shifts/rulesNavigation';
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
  showPayrollPreparation?: boolean;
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

type BlockerResult = Extract<Awaited<ReturnType<typeof getPayrollSettingsBlockers>>, {ok:true}>['data'];

// A one-shot, same-document position hint: never store results, payroll amounts
// or the selected person's details in browser storage/URL. The only history
// state is an opaque receipt; the current server action still authorizes the read.
const blockerReturnKey = 'careRecordBlockerReturn';
type BlockerReturn = { token: string; scope: string; lifetime: AbortSignal; expires: number;
  month: string; page: number; rowHref: string; origin: string; editor: string; menu?: string };
let blockerReturn: BlockerReturn | undefined;

function locationKey(url: URL) {
  const query = new URLSearchParams(url.search);
  query.sort();
  return url.pathname + '?' + query.toString();
}

function validBlockerReturn(scope: string) {
  const entry = blockerReturn;
  if (!entry || entry.scope !== scope || entry.lifetime.aborted || entry.expires <= Date.now()) {
    blockerReturn = undefined;
    return undefined;
  }
  return entry;
}

function rememberBlockerReturn(scope: string, month: string, page: number, rowHref: string) {
  const editor = new URL(rowHref, window.location.origin);
  if (editor.origin !== window.location.origin || editor.pathname !== '/app/attendance-v2/settings/payroll') return false;
  try {
    const token = crypto.randomUUID();
    blockerReturn = { token, scope, month, page, rowHref, origin: locationKey(new URL(window.location.href)),
      editor: locationKey(editor), lifetime: captureWorkspaceSession(), expires: Date.now() + 30 * 60_000 };
    window.history.replaceState({ ...window.history.state, [blockerReturnKey]: token }, '', window.location.href);
    return true;
  } catch {
    blockerReturn = undefined;
    return false;
  }
}

function blockerMenuReceipt(scope: string, menu: URL) {
  const entry = validBlockerReturn(scope);
  if (!entry || entry.editor !== locationKey(new URL(window.location.href))) return null;
  entry.menu = locationKey(menu);
  return { [blockerReturnKey]: entry.token };
}

function takeBlockerReturn(scope: string) {
  const entry = validBlockerReturn(scope);
  const current = locationKey(new URL(window.location.href));
  if (!entry || window.history.state?.[blockerReturnKey] !== entry.token ||
    (current !== entry.origin && current !== entry.menu)) return undefined;
  blockerReturn = undefined;
  return entry;
}

// Initial settings never traverses the monthly register. Only an explicit
// check/page change or returning from an explicitly opened condition editor
// re-reads the same authorized month and page.
function SettingsBlockers({ org, month, scope }: { org: string; month: string; scope: string }) {
  const router = useRouter();
  const [data, setData] = useState<BlockerResult>();
  const [checkedMonth, setCheckedMonth] = useState(month);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const busy = useRef(false);
  const resultArea = useRef<HTMLElement>(null);
  const focusReturn = useRef<BlockerReturn | undefined>(undefined);
  const check = useCallback(async (page: number, readMonth: string, returning?: BlockerReturn) => {
    if (busy.current) return;
    busy.current = true;
    const lifetime = captureWorkspaceSession();
    focusReturn.current = returning;
    setCheckedMonth(readMonth);
    setLoading(true); setData(undefined); setError(false);
    try {
      const result = await readActionResult(getPayrollSettingsBlockers(org, readMonth, page));
      if (!lifetime.aborted) setData(result);
    } catch {
      if (!lifetime.aborted) setError(true);
    } finally {
      busy.current = false;
      if (!lifetime.aborted) setLoading(false);
    }
  }, [org]);
  useEffect(() => {
    // Only consume on committed navigation, after its history receipt is set.
    const timer = window.setTimeout(() => {
      const receipt = takeBlockerReturn(scope);
      if (receipt) void check(receipt.page, receipt.month, receipt);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [scope, check]);
  useEffect(() => {
    if (loading || (!data && !error) || !focusReturn.current) return;
    const receipt = focusReturn.current;
    focusReturn.current = undefined;
    if (receipt.lifetime.aborted) return;
    const row = Array.from(resultArea.current?.querySelectorAll<HTMLAnchorElement>('a[href]') ?? [])
      .find(link => link.getAttribute('href') === receipt.rowHref);
    (row ?? resultArea.current?.querySelector<HTMLElement>('[role="status"]'))?.focus();
  }, [data, error, loading]);

  function openCondition(event: MouseEvent<HTMLElement>, href: string, page: number) {
    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    if (rememberBlockerReturn(scope, checkedMonth, page, href)) {
      event.preventDefault();
      router.push(href);
    }
  }

  return <Box component="section" ref={resultArea} aria-label="給与設定の不足確認">
    <AppButton variant="text" loading={loading} disabled={loading} onClick={() => void check(0, month)}>給与設定の不足を確認</AppButton>
    {error && <Typography color="text.secondary" variant="body2" role="status" tabIndex={-1}>{checkedMonth}締め分の設定確認事項を取得できませんでした。</Typography>}
    {data && <Stack spacing={1}>
      <Typography variant="body2" role="status" tabIndex={-1}>{checkedMonth}締め　{!data.enabled ? '利用停止中のため確認対象外' :
        data.total ? '設定の確認事項 '+data.total+'件（'+(data.page*12+1)+'〜'+(data.page*12+data.rows.length)+'件）' :
          '担当範囲の給与一覧で確認できる設定不足はありません。'}</Typography>
      {data.rows.length > 0 && <Stack component="ul" sx={{ p:0, m:0, listStyle:'none', borderTop:1, borderColor:'divider' }}>
        {data.rows.map((item, i) => <Box component="li" key={item.href+i} sx={{ borderBottom:1, borderColor:'divider', py:1, px:1.5 }}>
          <Typography fontWeight={500}>{item.name}　{item.period}</Typography>
          <Typography variant="body2">{item.reason}</Typography>
          <AppButton variant="text" href={item.href} onClick={event => openCondition(event, item.href, data.page)}>確認する</AppButton>
        </Box>)}
      </Stack>}
      <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center">
        {data.page > 0 && <AppButton variant="text" onClick={() => void check(data.page-1, checkedMonth)}>前へ</AppButton>}
        {(data.page+1)*12 < data.total && <AppButton variant="text" onClick={() => void check(data.page+1, checkedMonth)}>次へ</AppButton>}
      </Stack>
    </Stack>}
  </Box>;
}

// One editor per responsibility, shared by the specialist routes. The settings landing never mounts unselected editors.
// Explicit specialist links still open the exact authorised editor directly.
export function AttendanceSettingsPanels({
  org, canWork, canPayroll, owner, initialPane, payrollTarget, onStaffLoaded, persistChoice, ruleDate, targetStaff, canAccounts, showPayrollPreparation,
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

  const [holidayRequest, setHolidayRequest] = useState<number>();

  function select(id: Selection, focusedHoliday = false) {
    if (id !== 'menu' && !allowed.includes(id)) return;
    setPane(id);
    setHolidayRequest(previous => focusedHoliday ? (previous ?? 0) + 1 : undefined);
    if (id !== 'menu') setVisited(items => items.includes(id) ? items : [...items, id]);
    if (persistChoice) {
      const url = new URL(window.location.href);
      url.searchParams.set('settingsPane', id);
      const receipt = id === 'menu' && active === 'payroll' && canPayroll && payrollWorkspace?.org === org
        ? blockerMenuReceipt(payrollWorkspace.key, url) : null;
      window.history.replaceState(receipt, '', url.pathname + url.search);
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
      {showPayrollPreparation && canPayroll && payrollWorkspace?.org === org && <Box>
        <SettingsBlockers key={payrollWorkspace.key} org={org} month={currentMonth()} scope={payrollWorkspace.key} />
        <AppButton variant="text" href={payrollHref({ month: currentMonth(), staff: 'all', filter: 'all', page: 0, status: 'prepare' })}>
          給与計算の準備を確認
        </AppButton>
      </Box>}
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
          ruleDate={ruleDate} targetStaff={targetStaff} holidayRequest={holidayRequest} onOpenIndividual={() => select('individual', true)} />}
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
  const { currentOrg, userId } = useWorkspace();
  const params = useSearchParams();
  const router = useRouter();
  const [failedExportReturn, setFailedExportReturn] = useState<string | null>(null);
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
  // Ordinary office settings may link here while retaining one of its
  // allowlisted work origins. Reject competing hints and check current access.
  const permissions = currentOrg.effectivePermissions;
  const generalOrigin = !params.has('fromWork') && !params.has('payrollMonth') && permissions;
  const shiftQuery = generalOrigin && !params.has('from') && !params.has('exportReturn') && permissions.shifts.view === 'all'
    && checkManagementPermission(permissions, 'organization') ? shiftReturnQuery(params) : undefined;
  const exportBack = generalOrigin && !params.has('shiftTab')
    && params.getAll('from').length === 1 && params.get('from') === 'report-export'
    && checkManagementPermission(permissions, 'reports') && checkManagementPermission(permissions, 'integrations');
  const exportToken = exportBack ? reportExportSettingsToken(params) : null;
  const back = workBack || ((fromUrl ?? initialPane) !== 'payroll' ? salaryBack : null)
    || (shiftQuery ? '/app/shifts/manage?' + shiftQuery : exportBack ? '/app/reports?view=export' : null);
  const backLabel = workBack ? '勤務実績に戻る' : salaryBack ? '給与管理に戻る'
    : shiftQuery ? 'シフト管理に戻る' : '帳票・出力に戻る';
  return <PageLayout><PageBody maxWidth={false}>
    <Box sx={{ maxWidth: '62rem', minWidth: 0 }}>
    <PageHeader title="勤怠・給与設定" description={currentOrg.name} actions={back ?
      exportBack && exportToken !== null
        ? <AppButton variant="text" onClick={() => {
          const destination = completeReportExportSettingsReturn({ userId, organizationId: currentOrg.id }, exportToken);
          if (destination) router.replace(destination);
          else setFailedExportReturn(exportToken);
        }}>{backLabel}</AppButton>
        : <AppButton variant="text" href={back}>{backLabel}</AppButton> : undefined} />
    {exportBack && exportToken !== null && failedExportReturn === exportToken &&
      <Alert severity="warning">元の帳票の検索条件を復元できませんでした。元の帳票画面から出力先の設定を開き直してください。</Alert>}
    <AttendanceSettingsPanels key={currentOrg.id} org={currentOrg.id} owner={a.owner}
      canWork={a.work_settings} canPayroll={a.payroll_manage || a.any_payroll_manage}
      initialPane={fromUrl ?? initialPane} payrollTarget={payrollTarget} canAccounts={!!currentOrg.effectivePermissions && checkManagementPermission(currentOrg.effectivePermissions, 'accounts')} persistChoice ruleDate={ruleDate} targetStaff={targetStaff} showPayrollPreparation />
    </Box>
  </PageBody></PageLayout>;
}
