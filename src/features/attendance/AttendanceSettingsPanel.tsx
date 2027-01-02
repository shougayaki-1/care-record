'use client';

import { useRef, useState } from 'react';
import { getAttendanceSettings, saveAttendanceSetting } from '@/app/actions/attendanceSettings';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import {
  AppButton, AppTextField, DateTimeField, MultiSelectField, PageBody, PageHeader, PageLayout,
  SectionCard, SelectField, SwitchField,
} from '@/components/ui';
import { Alert, Box, LinearProgress, Stack, Typography } from '@/components/ui/mui';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useFetchData } from '@/hooks/useFetchData';
import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';
import { ATTENDANCE_PERMISSIONS } from '@/utils/permissions';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import {
  type AttendanceSettings, type Audience, type SettingChange, changePermissions, distinctLabel,
  offsetDate, permissionNames,
} from './settings';

type Section = 'office' | 'staff' | 'member';
type Editor = {
  data: AttendanceSettings;
  saving: boolean;
  save: (change: SettingChange) => Promise<boolean>;
};
type Staff = AttendanceSettings['staff'][number];
type Member = AttendanceSettings['members'][number];

function OfficeEditor({ data, saving, save }: Editor) {
  const [office, setOffice] = useState(data.office);
  const changed = office.enabled !== data.office.enabled || office.manualApproval !== data.office.manualApproval
    || office.employerConfirmed !== data.office.employerConfirmed;
  return <SectionCard>
    <Stack spacing={2}>
      <Typography variant="h6" component="h2">給与計算の雇用主</Typography>
      <Typography role="status">{data.office.employerConfirmed ? '単独の雇用主として確認済み' : '事業所の単独雇用主は未確認'}</Typography>
      <SwitchField label="この事業所を単独の雇用主として給与を計算する" checked={office.employerConfirmed}
        disabled={saving}
        helperText="単独の雇用主であることを確認できた場合に選択してください。登録済みの複数事業所の雇用関係は優先されます。"
        onChange={e => setOffice({ ...office, employerConfirmed: e.target.checked })} />
      <Box sx={{ borderTop: 1, borderColor: 'divider', pt: 2 }}>
        <Typography variant="h6" component="h2">事業所の運用</Typography>
      </Box>
      <SwitchField label="勤怠・給与を利用する" checked={office.enabled} disabled={saving}
        helperText="停止中も提供記録と内勤記録の通常業務、保存済みの履歴の閲覧は続けられます。"
        onChange={e => setOffice({ ...office, enabled: e.target.checked })} />
      <SwitchField label="手入力の勤務に承認を求める" checked={office.manualApproval} disabled={saving}
        helperText="提供記録と内勤記録は、元の記録が承認されると自動で反映されます。"
        onChange={e => setOffice({ ...office, manualApproval: e.target.checked })} />
      {changed && <Typography variant="body2" color="text.secondary" role="status">変更は未保存です。運用設定を保存してください。</Typography>}
      <AppButton loading={saving} onClick={() => void save({ kind: 'office', ...office })}>運用設定を保存</AppButton>
    </Stack>
  </SectionCard>;
}

function MemberEditor({ member, data, saving, save }: Editor & { member: Member }) {
  const [permissions, setPermissions] = useState(member.permissions);
  if (member.owner) return <Alert severity="info">オーナーはこの事業所の全職員を管理できます。</Alert>;
  const options: Audience[] = [
    { scope: 'all', targetId: null, label: '事業所全員' },
    ...data.groups.map(group => ({ scope: 'group' as const, targetId: group.id, label: '所属　' + group.name })),
    ...data.staff.map(staff => ({ scope: 'staff' as const, targetId: staff.id, label: '職員　' + distinctLabel(staff, data.staff) })),
  ];
  function submit(revoke: boolean) {
    void save({ kind: 'member', id: member.id, version: member.version, permissions: revoke ? [] : permissions });
  }
  return <Stack spacing={2.5}>
    {!member.available && <Alert severity="warning">現在このアカウントには権限を追加できません。</Alert>}
    <Typography variant="body2" color="text.secondary">
      各業務を担当できる範囲を指定します。空欄は権限なし。給与管理には同じ範囲の給与閲覧を含みます。
    </Typography>
    <Typography variant="body2" color="text.secondary">自分の勤務・公開済み明細の閲覧は、職員との連携によって別に決まります。</Typography>
    {ATTENDANCE_PERMISSIONS.map(permission => {
      const assigned = permissions.filter(item => item.permission === permission);
      const selected = options.filter(option => assigned.some(item =>
        item.scope === option.scope && item.targetId === option.targetId));
      return <MultiSelectField key={permission} label={permissionNames[permission]}
        disabled={saving || !member.available} options={options} value={selected}
        placeholder="権限なし" getOptionLabel={option => option.label}
        getOptionValue={option => option.scope + '/' + option.targetId}
        helperText={assigned.length !== selected.length ? '削除済みの対象があります。選択し直すと対象から外れます。' : undefined}
        onChange={value => setPermissions(changePermissions(permissions, permission, value))} />;
    })}
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
      <AppButton loading={saving} disabled={!member.available} onClick={() => submit(false)}>権限を保存</AppButton>
      {member.permissions.length > 0 && <AppButton intent="danger" variant="outlined" disabled={saving}
        onClick={() => submit(true)}>勤怠・給与の担当をすべて解除</AppButton>}
    </Stack>
  </Stack>;
}

function MemberPanel(props: Editor & { initialMember?: string; embedded?: boolean }) {
  const { data, saving, initialMember, embedded } = props;
  const [selected, setSelected] = useState(initialMember ?? '');
  const member = data.members.find(item => item.id === selected);
  return <SectionCard>
    <Stack spacing={3}>
      {!embedded && <SelectField label="アカウント" value={member?.id ?? ''} disabled={saving}
        onChange={setSelected} options={data.members.map(row => ({
          label: distinctLabel(row, data.members) + (row.owner ? '（オーナー）' : ''), value: row.id,
        }))} />}
      {selected && !member && <Alert severity="warning">対象のアカウントを確認できません。</Alert>}
      {member && <MemberEditor key={member.id + '/' + member.version} member={member} {...props} />}
      {!embedded && <AppButton variant="text" href="/app/staff/attendance">職員の所属を設定</AppButton>}
    </Stack>
  </SectionCard>;
}

function StaffEditor({ staff, data, saving, save }: Editor & { staff: Staff & Staff['periods'][number] }) {
  const [groupId, setGroupId] = useState(staff.groupId ?? '');
  const [startsOn, setStartsOn] = useState(staff.startsOn ?? '');
  const [lastDay, setLastDay] = useState(offsetDate(staff.endsBefore, -1));
  const retirement = useRef<HTMLInputElement>(null);
  const [excluded, setExcluded] = useState(staff.excluded);
  const [payrollExcluded, setPayrollExcluded] = useState(staff.payrollExcluded);
  const [confirmBinding, setConfirmBinding] = useState(false);
  const [rehire, setRehire] = useState(false);
  const member = data.members.find(item => item.id === staff.memberId);
  const retainRecipient = staff.formerBinding && !rehire;
  const requireConfirmation = staff.needsConfirmation && !retainRecipient;
  const invalid = Boolean(
    (lastDay && startsOn && lastDay < startsOn) ||
    (rehire && (!startsOn || !staff.endsBefore || startsOn < staff.endsBefore)),
  );
  return <Stack spacing={2}>
    <Typography component="h3" variant="subtitle1">現在の状態</Typography>
    <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 1.5, m: 0, overflowWrap: 'anywhere' }}>
      <Typography component="dt" variant="body2" color="text.secondary">ログインアカウント</Typography>
      <Typography component="dd" sx={{ m: 0 }}>{member ? distinctLabel(member, data.members) : staff.linked ? '連携先を確認できません' : '未連携'}</Typography>
      <Typography component="dt" variant="body2" color="text.secondary">事業所での利用</Typography>
      <Typography component="dd" sx={{ m: 0 }}>{member ? member.available ? '利用可能' : '利用不可' : '確認できません'}</Typography>
      <Typography component="dt" variant="body2" color="text.secondary">シフト・提供記録の担当候補</Typography>
      <Typography component="dd" sx={{ m: 0 }}>{staff.archived ? '非表示' : '表示中'}</Typography>
    </Box>
    {!member && <Typography variant="body2" color="text.secondary">本人のログインアカウントが未連携でも、管理者は勤務の確認や給与計算を行えます。</Typography>}
    {retainRecipient && <Alert severity="info">
      この期間の給与の受取人は変更されません。再雇用の場合は在籍期間を追加してください。
    </Alert>}
    {requireConfirmation && <SwitchField
      label="名簿に紐付け直したアカウントが本人であることを確認しました"
      helperText="確認するまで本人の閲覧を保留します。別のアカウント宛ての明細は引き継がれません。"
      checked={confirmBinding} disabled={saving || !member} onChange={e => setConfirmBinding(e.target.checked)} />}
    <Typography component="h3" variant="subtitle1" sx={{ borderTop: 1, borderColor: 'divider', pt: 2 }}>所属・在籍期間</Typography>
    <SelectField label="所属" value={groupId || 'none'} onChange={value => setGroupId(value === 'none' ? '' : value)} disabled={saving}
      options={[{ label: '指定なし', value: 'none' }, ...data.groups.map(group => ({ label: group.name, value: group.id }))]}
      helperText="所属を変えると、この職員を担当する管理者の範囲も変わります。" />
    {staff.endsBefore && !staff.periods.some(p => p.startsOn && p.startsOn >= staff.endsBefore!) &&
      <SwitchField label="再雇用として新しい在籍期間を追加" checked={rehire} disabled={saving}
      onChange={e => {
        const next = e.target.checked;
        setRehire(next);
        setStartsOn(next ? '' : staff.startsOn ?? '');
        setLastDay(next ? '' : offsetDate(staff.endsBefore, -1));
      }} />}
    <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
      <Typography variant="body2">退職日を含む期間が在籍期間です。名簿表示とアカウントの所属は別に管理します。</Typography>
      {!lastDay && !rehire && <AppButton variant="text" disabled={saving} onClick={() => retirement.current?.focus()}>
        退職日を登録
      </AppButton>}
    </Stack>
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
      <DateTimeField kind="date" label="入職日" value={startsOn} required={rehire}
        disabled={saving} onChange={e => setStartsOn(e.target.value)} />
      <DateTimeField inputRef={retirement} kind="date" label="退職日（最終在籍日）" value={lastDay}
        disabled={saving} onChange={e => setLastDay(e.target.value)} />
    </Stack>
    {invalid && <Alert severity="warning">日付の順序を確認してください。再雇用は前回の退職日の翌日から指定できます。</Alert>}
    <Typography component="h3" variant="subtitle1" sx={{ borderTop: 1, borderColor: 'divider', pt: 2 }}>勤怠・給与計算の対象</Typography>
    <SwitchField label="勤怠の対象に含める" checked={!excluded} disabled={saving}
      onChange={e => setExcluded(!e.target.checked)} />
    <SwitchField label="給与計算の対象に含める" checked={!payrollExcluded} disabled={saving}
      onChange={e => setPayrollExcluded(!e.target.checked)} />
    <AppButton loading={saving} disabled={invalid || (requireConfirmation && !confirmBinding)}
      onClick={() => void save({
        kind: 'staff', id: staff.id, version: staff.version, bindingVersion: staff.bindingVersion,
        startsOn: startsOn || null, endsBefore: offsetDate(lastDay, 1) || null, groupId: groupId || null,
        excluded, payrollExcluded, confirmBinding: requireConfirmation && confirmBinding, rehire,
      })}>職員の設定を保存</AppButton>
  </Stack>;
}

function StaffPanel(props: Editor & { initialStaff?: string; embedded?: boolean; returnToWork?: string; returnToPayroll?: string }) {
  const { data, saving, save, initialStaff, embedded } = props;
  const [selected, setSelected] = useState(initialStaff ?? '');
  const [name, setName] = useState('');
  const [employment, setEmployment] = useState('');
  const person = data.staff.find(item => item.id === selected);
  const period = employment ? person?.periods.find(row => row.employmentId === employment) : person?.periods[0];
  const staff = person && period && { ...person, ...period };
  return <Stack spacing={2}>
    <SectionCard>
      <Stack spacing={2}>
        {data.staff.length === 0 ? <Alert severity="info">スタッフ名簿に職員を登録してください。</Alert>
          : !embedded && <SelectField label="職員" value={person?.id ?? ''} onChange={id => { setSelected(id); setEmployment(''); }} disabled={saving}
            options={data.staff.map(row => ({
              value: row.id, label: distinctLabel(row, data.staff) + (row.archived ? '（名簿アーカイブ）' : ''),
            }))} />}
        {selected && !staff && <Alert severity="warning">指定した職員または在籍期間を確認できません。</Alert>}
        {person && (person.periods.length > 1 || !period) && <SelectField label="在籍期間" disabled={saving}
          value={staff?.employmentId ?? ''} onChange={setEmployment} options={person.periods.map(row => ({
            value: row.employmentId ?? '',
            label: (row.startsOn ?? '開始日未設定') + ' 〜 ' + (offsetDate(row.endsBefore, -1) || '退職日未設定'),
          }))} />}
        {staff && staff.id === initialStaff && props.returnToWork &&
          <AppButton variant="text" href={props.returnToWork} disabled={saving}>勤務実績に戻る</AppButton>}
        {staff && staff.id === initialStaff && props.returnToPayroll &&
          <AppButton variant="text" href={props.returnToPayroll} disabled={saving}>給与管理に戻る</AppButton>}
        {staff && <StaffEditor key={[staff.id, staff.employmentId, staff.version, staff.bindingVersion, staff.periods.length].join('/')} staff={staff} {...props} />}
      </Stack>
    </SectionCard>
    <SectionCard>
      <Box component={embedded ? 'details' : 'section'}>
      <Typography variant="h6" component={embedded ? 'summary' : 'h2'}>所属を追加</Typography>
      <Stack spacing={2} mt={1.5}>
        <AppTextField label="所属名" value={name} disabled={saving} slotProps={{ htmlInput: { maxLength: 60 } }}
          onChange={e => setName(e.target.value)} />
        <AppButton variant="outlined" disabled={saving || !name.trim()}
          onClick={async () => { if (await save({ kind: 'group', name })) setName(''); }}>所属を追加</AppButton>
        <AppButton variant="text" href="/app/accounts/attendance">所属ごとの担当権限を設定</AppButton>
      </Stack>
      </Box>
    </SectionCard>
  </Stack>;
}

export function AttendanceSettingsPanel({ organizationId, section, initialStaff, initialMember, embedded, onOfficeChanged, returnToWork, returnToPayroll }: {
  organizationId: string; section: Section; initialStaff?: string; initialMember?: string; embedded?: boolean;
  returnToWork?: string; returnToPayroll?: string;
  onOfficeChanged?: (enabled: boolean, manualApproval: boolean) => void;
}) {
  const { data, setData, error, loading, refetch } = useFetchData<AttendanceSettings | null>(
    () => readActionResult(getAttendanceSettings(organizationId)), null, true, undefined, organizationId,
  );
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState<unknown>(null);
  async function save(change: SettingChange) {
    if (busy.current || failure) return false;
    busy.current = true;
    const session = captureWorkspaceSession();
    setSaving(true);
    setNotice('');
    try {
      const actual = await readActionResult(saveAttendanceSetting(organizationId, change));
      if (session.aborted) return false;
      setData(actual);
      if (change.kind === 'office') onOfficeChanged?.(actual.office.enabled, actual.office.manualApproval);
      setNotice('保存後の内容を読み込みました。');
      return true;
    } catch (e) {
      if (!session.aborted) setFailure(e);
      return false;
    } finally {
      busy.current = false;
      if (!session.aborted) setSaving(false);
    }
  }
  const problem = error ?? failure;
  if (problem) return <Alert severity="error" action={needsActionRecovery(problem) ? <RecoveryLogoutButton /> :
    <AppButton variant="text" onClick={() => { setFailure(null); setNotice(''); void refetch(); }}>最新の設定を確認</AppButton>}>
    {getActionErrorMessage(problem, '最新の設定を確認してください。')}
  </Alert>;
  if (!data || loading) return <LinearProgress aria-label="設定を読み込んでいます" />;
  const props = { data, saving, save };
  return <Stack spacing={2}>
    {notice && <Alert severity="success" onClose={() => setNotice('')}>{notice}</Alert>}
    {section === 'member' ? <MemberPanel key={initialMember} initialMember={initialMember} embedded={embedded} {...props} />
      : section === 'staff' ? <StaffPanel key={initialStaff} initialStaff={initialStaff} returnToWork={returnToWork} returnToPayroll={returnToPayroll} embedded={embedded} {...props} />
      : <OfficeEditor key={data.office.version} {...props} />}
  </Stack>;
}

export function AttendanceDirectory({ section, initialStaff, initialMember, returnToWork, returnToPayroll }: {
  section: 'staff' | 'member'; initialStaff?: string; initialMember?: string; returnToWork?: string; returnToPayroll?: string;
}) {
  const { currentOrg, loading } = useWorkspace();
  const isStaff = section === 'staff';
  return <PageLayout>
    <PageBody maxWidth="md">
      <PageHeader title={isStaff ? '所属・在籍期間と勤怠の対象' : '勤怠・給与の権限'}
        description={currentOrg?.name}
        actions={<AppButton variant="outlined" href={isStaff ? '/app/staff'
          : initialMember ? '/app/accounts?member=' + encodeURIComponent(initialMember) : '/app/accounts'}>
          {isStaff ? 'スタッフ名簿へ' : 'アカウント管理へ'}
        </AppButton>} />
      {loading ? <LinearProgress /> : currentOrg?.role === 'owner'
        ? <AttendanceSettingsPanel key={currentOrg.id} organizationId={currentOrg.id} section={section}
          initialStaff={initialStaff} initialMember={initialMember} returnToWork={returnToWork} returnToPayroll={returnToPayroll} />
        : <Alert severity="warning">この設定を変更できるのは事業所のオーナーです。</Alert>}
      <AppButton sx={{ mt: 2 }} variant="text" href="/app/attendance-v2/settings">勤怠・給与設定へ</AppButton>
    </PageBody>
  </PageLayout>;
}
