'use client';

import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { AppButton, MonthField, SectionCard } from '@/components/ui';
import { Box, IconButton, Stack, Tab, Tabs, Tooltip, Typography } from '@/components/ui/mui';
import EditIcon from '@mui/icons-material/Edit';
import type { Workspace } from '@/context/WorkspaceContext';
import { AttendanceSettingsPanel } from '@/features/attendance/AttendanceSettingsPanel';
import type { AttendanceAccess } from '@/features/attendance/settings';
import { currentMonth, validMonth } from '@/features/attendance/payroll/presentation';
import { monthRange } from '@/features/attendance/work/format';
import { checkManagementPermission } from '@/utils/permissions';
import { staffRelatedQuery } from '@/features/people/staffLocation';
import { WorkSettingsEditor } from '../attendance-v2/settings/work/WorkSettingsEditor';
import { PayrollSettingsPage } from '../attendance-v2/settings/payroll/PayrollSettingsPage';

export type StaffData = {
  id: string;
  name: string;
  positions: string[] | null;
  employment_type: string | null;
  work_style: string | null;
  user_id: string | null;
  archived_at: string | null;
  sort_order: number | null;
  profiles?: { name: string } | null;
};

type Props = {
  org: Workspace;
  staff: StaffData;
  membershipId?: string;
  access: AttendanceAccess | null;
  newlyRegistered?: boolean;
  onEdit: (section?: 'account') => void;
  onArchive: () => void;
  onDelete: () => void;
  onOpenRelated: (href: string, kind: string, month: string, event: MouseEvent<HTMLElement>) => void;
};

export function StaffDetails({ org, staff, membershipId, access, newlyRegistered, onEdit, onArchive, onDelete, onOpenRelated }: Props) {
  const params = useSearchParams();
  const linked = Boolean(staff.user_id);
  const accountName = Array.isArray(staff.profiles) ? staff.profiles[0]?.name : staff.profiles?.name;
  const owner = org.role === 'owner';
  const accounts = checkManagementPermission(org.effectivePermissions, 'accounts');
  const shifts = org.effectivePermissions.shifts.view === 'all';
  const work = owner || access?.attendance;
  const rules = owner || access?.work_settings;
  const pay = owner || access?.payroll_manage;
  const register = pay || access?.payroll_read;
  const tabs = [
    { id: 'basic', label: '基本情報', show: true },
    { id: 'employment', label: '所属・在籍', show: owner },
    { id: 'work', label: '勤務条件・休暇', show: rules },
    { id: 'payroll', label: '雇用契約・給与条件', show: pay },
    { id: 'account', label: 'アカウント・権限', show: accounts || linked || !staff.archived_at },
  ].filter(item => item.show);
  const prefix = useId();
  const [pane, setPane] = useState(() => params?.get('staff') === staff.id ? params.get('pane') ?? 'basic' : 'basic');
  const [visited, setVisited] = useState([pane]);
  const active = tabs.some(tab => tab.id === pane) ? pane : 'basic';
  const requestedFocus = useRef<string | null>(null);
  useEffect(() => {
    if (requestedFocus.current !== active) return;
    requestedFocus.current = null;
    document.getElementById(prefix + active)?.focus();
  }, [active, prefix]);
  const [month, setMonth] = useState(() => {
    const initial = params?.get('month') ?? undefined;
    return initial && validMonth(initial) ? initial : currentMonth();
  });
  const origin = Object.fromEntries(staffRelatedQuery(staff.id, month));
  const workQuery = new URLSearchParams({ staff: staff.id, ...monthRange(month), ...origin });
  const payrollQuery = new URLSearchParams({ staff: staff.id, month, ...origin });
  const shiftQuery = new URLSearchParams({ shiftTab: 'byStaff', calendarMonth: month, staff: staff.id, ...origin });
  const workHref = '/app/attendance-v2/work?' + workQuery;
  const shiftHref = '/app/shifts/manage?' + shiftQuery;
  const payrollHref = '/app/attendance-v2/payroll?' + payrollQuery;
  function syncLocation(id: string, selectedMonth: string) {
    if (window.location.pathname !== '/app/staff') return;
    const query = new URLSearchParams({ staff: staff.id, pane: id, month: selectedMonth });
    window.history.replaceState(null, '', '/app/staff?' + query);
  }
  function changeTab(id: string, focus = false) {
    if (focus) requestedFocus.current = id;
    setPane(id);
    if (!visited.includes(id)) setVisited([...visited, id]);
    syncLocation(id, month);
  }
  function openRelated(event: MouseEvent<HTMLElement>, href: string, kind: string) {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    syncLocation(active, month);
    onOpenRelated(href, kind, month, event);
  }
  const links = <Stack component="section" aria-label="関連業務" spacing={1.5} sx={{ pt: 2, borderTop: 1, borderColor: 'divider' }}>
    <Typography component="h3" variant="subtitle1">関連業務</Typography>
    <Stack direction="row" useFlexGap flexWrap="wrap" gap={1.5} alignItems="center">
      <Box sx={{ width: 'min(100%, 13rem)' }}>
        <MonthField label="対象月" value={month} onChange={e => {
          if (validMonth(e.target.value)) {
            setMonth(e.target.value);
            syncLocation(active, e.target.value);
          }
        }} />
      </Box>
      <Stack direction="row" useFlexGap flexWrap="wrap" gap={0.5}>
        {work && <AppButton href={workHref} data-staff-related="work" onClick={event => openRelated(event,workHref,'work')}
          variant="text" intent="secondary">勤務実績を確認</AppButton>}
        {shifts && <AppButton href={shiftHref} data-staff-related="shifts" onClick={event => openRelated(event,shiftHref,'shifts')}
          variant="text" intent="secondary">シフトを確認</AppButton>}
        {register && <AppButton href={payrollHref} data-staff-related="payroll" onClick={event => openRelated(event,payrollHref,'payroll')}
          variant="text" intent="secondary">給与管理で確認</AppButton>}
      </Stack>
    </Stack>
  </Stack>;

  // The roster is the only source we have before opening a settings editor.
  // Do not infer missing pay terms or an active employment from a roster row.
  const rosterStatus = [staff.employment_type, staff.positions?.join('・'),
    staff.archived_at && '記録・シフトの担当候補には非表示', linked ? 'アカウント連携済み' : 'アカウント未連携']
    .filter(Boolean).join(' ・ ');
  const available = tabs.some(tab => tab.id === 'account');
  const action = staff.archived_at ? undefined : pay ? { text: '給与条件を確認', tab: 'payroll' }
    : rules ? { text: '勤務条件・休暇を確認', tab: 'work' }
      : !linked && available ? { text: 'アカウントとの連携を確認', tab: 'account' } : undefined;

  return <Stack spacing={2} sx={{ minWidth: 0 }}>
    <Typography variant="body2" color="text.secondary">{rosterStatus}</Typography>
    {active === 'basic' && !staff.archived_at && (action || newlyRegistered) && <Stack component="section" spacing={1}
      sx={{ pb: 2, borderBottom: 1, borderColor: 'divider' }} aria-label={newlyRegistered ? '登録後の設定' : '次の操作'}>
      {newlyRegistered && <Box>
        <Typography component="h3" variant="subtitle1" role="status">職員を登録しました</Typography>
        <Typography variant="body2" color="text.secondary">必要な設定だけ続けてください。</Typography>
      </Box>}
      <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ xs: 'stretch', sm: 'center' }} useFlexGap flexWrap="wrap" gap={1}>
        {action && <AppButton variant="outlined" onClick={() => changeTab(action.tab, true)}>{action.text}</AppButton>}
        {newlyRegistered && owner && <AppButton variant="text" intent="secondary" onClick={() => changeTab('employment', true)}>所属・在籍を設定</AppButton>}
        {newlyRegistered && !linked && available && action?.tab !== 'account' && <AppButton variant="text" intent="secondary" onClick={() => changeTab('account', true)}>アカウントとの連携（任意）</AppButton>}
      </Stack>
    </Stack>}
    <Tabs value={active} aria-label="職員詳細" variant="scrollable" allowScrollButtonsMobile
      onChange={(_, id: string) => changeTab(id)} sx={{ borderBottom: 1, borderColor: 'divider' }}>
      {tabs.map(tab => <Tab key={tab.id} id={prefix + tab.id} aria-controls={prefix + 'panel-' + tab.id}
        value={tab.id} label={tab.label} sx={{ px: 1, minWidth: 0, maxWidth: '100%', whiteSpace: 'normal' }} />)}
    </Tabs>
    {tabs.map(tab => <Box key={tab.id} hidden={active !== tab.id} role="tabpanel" id={prefix + 'panel-' + tab.id}
      aria-labelledby={prefix + tab.id} sx={{ minWidth: 0 }}>
      {(active === tab.id || visited.includes(tab.id)) && <>
        {tab.id === 'basic' && <Stack spacing={2.5} sx={{ maxWidth: '58rem' }}>
          <Box component="section">
            <Stack direction="row" alignItems="center" justifyContent="space-between" useFlexGap flexWrap="wrap" gap={1}>
              <Typography component="h3" variant="subtitle1">基本情報</Typography>
              {!staff.archived_at && <Tooltip title="基本情報を編集">
                <IconButton aria-label="基本情報を編集" onClick={() => onEdit()}><EditIcon fontSize="small" /></IconButton>
              </Tooltip>}
            </Stack>
            <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 13rem), 1fr))', gap: 2, my: 1 }}>
              {[
                ['氏名', staff.name], ['役職', staff.positions?.join('・')],
                ['雇用形態', staff.employment_type], ['勤務区分', staff.work_style],
              ].map(([label, value]) => <Box key={label} component="div">
                <Typography variant="body2" component="dt" color="text.secondary">{label}</Typography>
                <Typography component="dd" sx={{ m: 0 }}>{value || '未設定'}</Typography>
              </Box>)}
            </Box>
          </Box>
          {(work || register || shifts) && links}
          <Box component="section" sx={{ pt: 2, borderTop: 1, borderColor: 'divider' }}>
            <Stack spacing={1.5}>
              <Typography component="h3" variant="subtitle1">記録・シフトへの表示</Typography>
              <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 1, m: 0 }}>
                <Typography component="dt" variant="body2" color="text.secondary">担当者候補</Typography>
                <Typography component="dd" sx={{ m: 0 }}>{staff.archived_at ? '非表示' : '表示中'}</Typography>
              </Box>
              <Typography variant="body2" color="text.secondary">非表示にしても、在籍期間やログインアカウントの所属は変わりません。</Typography>
              <AppButton variant="outlined" intent="secondary" onClick={onArchive} sx={{ alignSelf: 'flex-start' }}>
                {staff.archived_at ? '名簿に復元' : '名簿から隠す'}
              </AppButton>
            </Stack>
          </Box>
          <Box component="section" sx={{ pt: 2, borderTop: 1, borderColor: 'divider' }}>
            <Stack spacing={1} alignItems="flex-start">
              <Typography component="h3" variant="subtitle1">名簿の削除</Typography>
              <Typography variant="body2" color="text.secondary">過去の記録は法定保存期間中保持されます。</Typography>
              <AppButton variant="text" intent="danger" aria-label={staff.name + 'を名簿から削除'} onClick={onDelete}>名簿から削除</AppButton>
            </Stack>
          </Box>
        </Stack>}
        {tab.id === 'employment' && owner && <Stack spacing={2} sx={{ maxWidth: '58rem' }}>
          <AttendanceSettingsPanel organizationId={org.id} section="staff" initialStaff={staff.id} embedded />
          <Typography component="h3" variant="subtitle1">休職・退職時の確認</Typography>
          <Typography variant="body2">最終在籍日を登録した後も、シフトや勤務実績、給与明細は基本情報の関連業務から確認できます。ログインの利用状態はアカウント・権限で別に確認してください。</Typography>
        </Stack>}
        {tab.id === 'work' && rules && <WorkSettingsEditor org={org.id} staffId={staff.id} />}
        {tab.id === 'payroll' && pay && <PayrollSettingsPage embedded staff={staff.id} month={month} />}
        {tab.id === 'account' && <SectionCard sx={{ maxWidth: '48rem' }}><Stack spacing={2} alignItems="flex-start">
          <Typography component="h3" variant="subtitle1">ログインアカウント</Typography>
          <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 1, m: 0, width: '100%' }}>
            <Typography component="dt" variant="body2" color="text.secondary">連携先</Typography>
            <Typography component="dd" sx={{ m: 0 }}>{linked ? accountName || 'アカウント名を確認できません' : '未連携'}</Typography>
            {accounts && linked && <>
              <Typography component="dt" variant="body2" color="text.secondary">この事業所への参加</Typography>
              <Typography component="dd" sx={{ m: 0 }}>{membershipId ? '所属中' : '現在の所属を確認できません'}</Typography>
            </>}
          </Box>
          {!staff.archived_at && <AppButton variant="outlined" onClick={() => onEdit('account')}>{linked ? 'ログインアカウントを変更' : '既存アカウントと連携'}</AppButton>}
          {accounts && membershipId && <AppButton variant="outlined"
            href={'/app/accounts?member=' + encodeURIComponent(membershipId) + '&pane=permissions'}>権限を管理</AppButton>}
          {accounts && !linked && !staff.archived_at && <AppButton
            href={'/app/accounts?inviteStaff=' + encodeURIComponent(staff.id)}>アカウントを招待</AppButton>}
        </Stack></SectionCard>}
      </>}
    </Box>)}
  </Stack>;
}
