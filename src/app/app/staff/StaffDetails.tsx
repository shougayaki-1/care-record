'use client';

import { useId, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AppButton, MonthField, SectionCard } from '@/components/ui';
import { Box, Stack, Tab, Tabs, Typography } from '@/components/ui/mui';
import type { Workspace } from '@/context/WorkspaceContext';
import { AttendanceSettingsPanel } from '@/features/attendance/AttendanceSettingsPanel';
import type { AttendanceAccess } from '@/features/attendance/settings';
import { currentMonth, validMonth } from '@/features/attendance/payroll/presentation';
import { monthRange } from '@/features/attendance/work/format';
import { checkManagementPermission } from '@/utils/permissions';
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
  onEdit: () => void;
  onArchive: () => void;
  onDelete: () => void;
};

export function StaffDetails({ org, staff, membershipId, access, onEdit, onArchive, onDelete }: Props) {
  const params = useSearchParams();
  const linked = Boolean(staff.user_id);
  const accountName = Array.isArray(staff.profiles) ? staff.profiles[0]?.name : staff.profiles?.name;
  const owner = org.role === 'owner';
  const accounts = checkManagementPermission(org.effectivePermissions, 'accounts');
  const shifts = org.effectivePermissions.shifts.view === 'all';
  const work = owner || access?.attendance || access?.any_attendance;
  const rules = owner || access?.work_settings;
  const pay = owner || access?.payroll_manage || access?.any_payroll_manage;
  const register = pay || access?.payroll_read || access?.any_payroll_read;
  const tabs = [
    { id: 'basic', label: '基本情報', show: true },
    { id: 'employment', label: '所属・在籍', show: owner },
    { id: 'work', label: '勤怠・休暇', show: work || shifts || rules },
    { id: 'payroll', label: '雇用契約・給与条件', show: pay },
    { id: 'account', label: 'アカウント・権限', show: accounts || linked || !staff.archived_at },
  ].filter(item => item.show);
  const prefix = useId();
  const [pane, setPane] = useState(() => params?.get('staff') === staff.id ? params.get('pane') ?? 'basic' : 'basic');
  const [visited, setVisited] = useState([pane]);
  const active = tabs.some(tab => tab.id === pane) ? pane : 'basic';
  const [month, setMonth] = useState(() => {
    const initial = params?.get('month') ?? undefined;
    return initial && validMonth(initial) ? initial : currentMonth();
  });
  const workQuery = new URLSearchParams({ staff: staff.id, ...monthRange(month) });
  const payrollQuery = new URLSearchParams({ staff: staff.id, month });
  const shiftQuery = new URLSearchParams({ shiftTab: 'byStaff', calendarMonth: month, staff: staff.id, from: 'staff' });
  function changeTab(id: string) {
    setPane(id);
    if (!visited.includes(id)) setVisited([...visited, id]);
    const query = new URLSearchParams({ staff: staff.id, pane: id, month });
    window.history.replaceState(null, '', '/app/staff?' + query);
  }
  const links = <Stack direction="row" flexWrap="wrap" useFlexGap gap={1} alignItems="center">
    {(work || shifts || register) && <MonthField label="対象月" value={month}
      onChange={e => { if (validMonth(e.target.value)) setMonth(e.target.value); }} />}
    {work && <AppButton href={'/app/attendance-v2/work?' + workQuery} variant="outlined">勤務実績を確認</AppButton>}
    {shifts && <AppButton href={'/app/shifts/manage?' + shiftQuery} variant="outlined">シフトを確認</AppButton>}
    {register && <AppButton href={'/app/attendance-v2/payroll?' + payrollQuery} variant="outlined">給与管理で確認</AppButton>}
  </Stack>;

  return <Stack spacing={2} sx={{ minWidth: 0, maxWidth: '58rem' }}>
    <Tabs value={active} aria-label="職員詳細" variant="scrollable" allowScrollButtonsMobile
      onChange={(_, id: string) => changeTab(id)} sx={{ borderBottom: 1, borderColor: 'divider' }}>
      {tabs.map(tab => <Tab key={tab.id} id={prefix + tab.id} aria-controls={prefix + 'panel-' + tab.id}
        value={tab.id} label={tab.label} sx={{ px: 1, minWidth: 0, maxWidth: '100%', whiteSpace: 'normal' }} />)}
    </Tabs>
    {tabs.map(tab => <Box key={tab.id} hidden={active !== tab.id} role="tabpanel" id={prefix + 'panel-' + tab.id}
      aria-labelledby={prefix + tab.id} sx={{ minWidth: 0 }}>
      {(active === tab.id || visited.includes(tab.id)) && <>
        {tab.id === 'basic' && <Stack spacing={2}>
          <SectionCard>
            <Stack direction="row" alignItems="center" justifyContent="space-between" useFlexGap flexWrap="wrap" gap={1}>
              <Typography component="h3" variant="subtitle1">名簿情報</Typography>
              {!staff.archived_at && <AppButton variant="outlined" onClick={onEdit}>編集</AppButton>}
            </Stack>
            <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 13rem), 1fr))', gap: 2, my: 1 }}>
              {[
                ['氏名', staff.name], ['役職', staff.positions?.join('・')],
                ['雇用形態', staff.employment_type], ['専従・兼務', staff.work_style],
              ].map(([label, value]) => <Box key={label} component="div">
                <Typography variant="body2" component="dt" color="text.secondary">{label}</Typography>
                <Typography component="dd" sx={{ m: 0 }}>{value || '未設定'}</Typography>
              </Box>)}
            </Box>
          </SectionCard>
          <Stack spacing={1}>
            <Typography component="h3" variant="subtitle1">名簿への表示　{staff.archived_at ? 'アーカイブ' : '通常'}</Typography>
            <Typography variant="body2" color="text.secondary">名簿への表示は、在籍期間やアカウントの所属とは別に設定します。</Typography>
            <Stack direction="row" useFlexGap flexWrap="wrap" gap={1}>
              <AppButton variant="outlined" intent="secondary" onClick={onArchive}>
                {staff.archived_at ? '名簿に復元' : '名簿からアーカイブ'}
              </AppButton>
              <AppButton variant="text" intent="danger" aria-label={staff.name + 'を名簿から削除'} onClick={onDelete}>名簿から削除</AppButton>
            </Stack>
          </Stack>
          {(work || register || shifts) && links}
        </Stack>}
        {tab.id === 'employment' && owner && <Stack spacing={2}>
          <AttendanceSettingsPanel organizationId={org.id} section="staff" initialStaff={staff.id} embedded />
          <Typography component="h3" variant="subtitle1">休職・退職時の確認</Typography>
          <Typography variant="body2">シフトの調整や休暇の申請、事業所のアカウント権限を個別に確認してください。</Typography>
          {links}
        </Stack>}
        {tab.id === 'work' && <Stack spacing={2}>
          {links}
          {rules && <WorkSettingsEditor org={org.id} staffId={staff.id} />}
        </Stack>}
        {tab.id === 'payroll' && pay && <PayrollSettingsPage embedded staff={staff.id} month={month} />}
        {tab.id === 'account' && <Stack spacing={1.5} alignItems="flex-start">
          <Typography>{linked ? '名簿との紐付け　' + (accountName || 'アカウント名を確認できません') : '名簿との紐付けなし'}</Typography>
          {!staff.archived_at && <AppButton variant="outlined" onClick={onEdit}>アカウントとの紐付けを編集</AppButton>}
          {accounts && linked && <Typography>{membershipId ? '事業所に所属中' : '現在の所属を確認できません'}</Typography>}
          {accounts && membershipId && <AppButton variant="outlined"
            href={'/app/accounts?member=' + encodeURIComponent(membershipId)}>アカウントと権限を確認</AppButton>}
          {accounts && !linked && !staff.archived_at && <AppButton
            href={'/app/accounts?inviteStaff=' + encodeURIComponent(staff.id)}>アカウントを招待</AppButton>}
        </Stack>}
      </>}
    </Box>)}
  </Stack>;
}
