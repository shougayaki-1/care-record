'use client';
import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';

import { useEffect, useRef, useState, useCallback, type MouseEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Box, Typography, Stack, IconButton, Tooltip, CircularProgress, Alert } from '@/components/ui/mui';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { PeopleDirectory, useDirectorySelection, type DirectoryReturnPosition } from '@/features/people/PeopleDirectory';
import { distinctLabel } from '@/features/attendance/settings';
import { getAttendanceAccess } from '@/app/actions/attendanceSettings';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { checkManagementPermission } from '@/utils/permissions';
import { StaffDetails, type StaffData } from './StaffDetails';
import { PeopleViewNavigation } from '@/components/layout/PeopleViewNavigation';
import { supabase } from '@/lib/supabase';
import { useWorkspace, type Workspace } from '@/context/WorkspaceContext';
import { useToast } from '@/components/ui/ToastProvider';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { AppButton, AppDialog, AppTextField, InnerPageHeader, CreatableMultiSelectField, SwitchField, PageBody, PageLayout, SelectField } from '@/components/ui';
import { useFetchData } from '@/hooks/useFetchData';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import {
  deleteStaffPositionPreset,
  getStaffPositionPresets,
  reorderStaffs,
  saveStaff,
  saveStaffPositionPreset,
  setStaffArchived,
  softDeleteStaff,
  type StaffPositionPreset,
} from '@/app/actions/staffs';

const EMPLOYMENT_TYPE_OPTIONS = ['常勤', '非常勤'] as const;
const WORK_STYLE_OPTIONS = ['兼務', '専従'] as const;
type EmploymentType = (typeof EMPLOYMENT_TYPE_OPTIONS)[number];
type WorkStyle = (typeof WORK_STYLE_OPTIONS)[number];

type AccountData = { id: string; membershipId: string; name: string; };
type StaffPageData = {
  staffList: StaffData[];
  accountList: AccountData[];
  positionPresets: StaffPositionPreset[];
};
const initialStaffPageData: StaffPageData = {
  staffList: [],
  accountList: [],
  positionPresets: [],
};

type StaffReturn = DirectoryReturnPosition & { scope: string; month: string; search: string; showArchived: boolean; session: AbortSignal; expires: number };
let pendingStaffReturn: StaffReturn | undefined;

export default function StaffPage() {
  const { currentOrg, loading, userId, workspaceSelectionPending } = useWorkspace();
  if (loading || workspaceSelectionPending || !currentOrg) return <Box p={5} textAlign="center"><CircularProgress /></Box>;
  if (!checkManagementPermission(currentOrg.effectivePermissions, 'staffs')) return <Alert severity="warning">職員名簿を表示できません。</Alert>;
  const scope = JSON.stringify([userId, currentOrg.id, currentOrg.role, currentOrg.effectivePermissions]);
  return <Roster key={scope} currentOrg={currentOrg} scope={scope} />;
}

function Roster({ currentOrg, scope }: { currentOrg: Workspace; scope: string }) {
  const { selected, select } = useDirectorySelection('staffs');
  const params = useSearchParams();
  const router = useRouter();
  const [returned] = useState(() => pendingStaffReturn?.scope === scope && pendingStaffReturn.staffId === selected
    && params?.get('month') === pendingStaffReturn.month && params?.get('pane') === 'basic'
    && !pendingStaffReturn.session.aborted && pendingStaffReturn.expires > Date.now() ? pendingStaffReturn : undefined);
  useEffect(() => { pendingStaffReturn = undefined; }, []);
  const selectionPageScroll = useRef(returned?.selectionPageScroll ?? 0);
  const [linkAccount] = useState(() => params?.get('link'));
  const [search, setSearch] = useState(returned?.search ?? '');
  const [createdStaff, setCreatedStaff] = useState<string | null>(null);
  const [ordering, setOrdering] = useState(false);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const { showToast } = useToast();
  const confirm = useConfirm();
  const [moving, setMoving] = useState(false);

  const [openModal, setModalOpen] = useState(false);
  const [editFocus, setEditFocus] = useState<'basic' | 'account'>('basic');
  const [editId, setEditId] = useState<string | null>(null);
  const [staffName, setStaffName] = useState('');
  const [staffPositions, setStaffPositions] = useState<string[]>([]);
  const [employmentType, setEmploymentType] = useState<EmploymentType>('常勤');
  const [workStyle, setWorkStyle] = useState<WorkStyle>('兼務');
  const [linkedUserId, setLinkedUserId] = useState<string>('none');
  const [showArchived, setShowArchived] = useState(returned?.showArchived ?? false);
  const [openPositionDialog, setOpenPositionDialog] = useState(false);
  const [newPositionName, setNewPositionName] = useState('');

  const fetchStaffData = useCallback(async (): Promise<StaffPageData> => {
      // 1. スタッフ一覧の取得
      const { data: staffsData, error: staffsError } = await supabase
        .from('staffs')
        .select(`id, name, positions, employment_type, work_style, user_id, archived_at, sort_order, profiles:profiles!user_id(name)`)
        .eq('organization_id', currentOrg.id)
        .order('sort_order', { ascending: true, nullsFirst: false })
        .order('name', { ascending: true });

      if (staffsError) throw staffsError;

      // 2. メンバーのアカウント一覧を安全に取得 (2段階クエリ)
      const { data: membersData, error: membersError } = await supabase
        .from('organization_members')
        .select('id, user_id')
        .eq('organization_id', currentOrg.id);

      if (membersError) throw membersError;
      const accounts: AccountData[] = [];
      if (membersData && membersData.length > 0) {
          const userIds = membersData.flatMap(m => m.user_id ? [m.user_id] : []);
          const { data: profilesData, error: profilesError } = await supabase
              .from('profiles')
              .select('id, name')
              .in('id', userIds);

          if (profilesError) throw profilesError;
          if (profilesData) {
              profilesData.forEach(p => {
                  const member = membersData.find(row => row.user_id === p.id);
                  if (member) accounts.push({ id: p.id, membershipId: member.id, name: p.name });
              });
          }
      }
      return {
        staffList: (staffsData as unknown as StaffData[]) || [],
        accountList: accounts,
        positionPresets: await readActionResult(getStaffPositionPresets(currentOrg.id)),
      };
  }, [currentOrg]);

  const {
    data: staffPageData,
    error: loadError,
    loading: isFetching,
    refetch: fetchData,
    setData: setStaffPageData,
  } = useFetchData(fetchStaffData, initialStaffPageData, true, undefined, currentOrg.id);
  const needsSignIn = needsActionRecovery(loadError);
  const { staffList, accountList, positionPresets } = staffPageData;
  const person = staffList.find(row => row.id === selected);
  const bindable = linkAccount && checkManagementPermission(currentOrg.effectivePermissions, 'accounts')
    ? accountList.find(member => member.membershipId === linkAccount &&
      !staffList.some(staff => staff.user_id === member.id)) : undefined;
  const access = useFetchData(async () => {
    // The organization-wide "any" values are only navigation hints. Never
    // expose a former selection's permissions when the selected staff changes.
    const staffId = person?.id;
    if (!staffId) return null;
    return { staffId, permissions: await readActionResult(getAttendanceAccess(currentOrg.id, staffId)) };
  }, null, Boolean(person) && currentOrg.role !== 'owner', undefined, currentOrg.id + '/' + (person?.id ?? ''));
  const targetedAccess = !access.loading && !access.error && person && access.data?.staffId === person.id
    ? access.data.permissions : null;
  const targetRefetch = access.refetch;
  useEffect(() => {
    if (!person || currentOrg.role === 'owner') return;
    // Attendance grants can change without changing the ordinary role.
    const refresh = () => { if (document.visibilityState === 'visible') void targetRefetch(); };
    document.addEventListener('visibilitychange', refresh);
    return () => document.removeEventListener('visibilitychange', refresh);
  }, [person, currentOrg.role, targetRefetch]);
  const moveFocus = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (moving) return;
    const button = moveFocus.current;
    moveFocus.current = null;
    if (!button?.isConnected || (document.activeElement !== document.body && document.activeElement !== button)) return;
    const target = button.disabled
      ? button.parentElement?.parentElement?.querySelector<HTMLButtonElement>('button[data-move]:enabled')
      : button;
    target?.focus();
  }, [moving, staffList]);

  const handleSave = async () => {
    if (busy.current || !staffName.trim()) return;
    busy.current = true;
    const session = captureWorkspaceSession();
    setSaving(true);
    const finalUserId = linkedUserId === 'none' ? null : linkedUserId;
    // 重複・空白を除いた役職の配列（複数・自由入力可）
    const finalPositions = Array.from(new Set(staffPositions.map(p => p.trim()).filter(Boolean)));

    try {
        const result = await readActionResult(saveStaff(currentOrg.id, {
          staffId: editId,
          name: staffName,
          positions: finalPositions,
          employmentType,
          workStyle,
          linkedUserId: finalUserId,
        }));
        if (session.aborted) return;
        showToast(editId ? '更新しました' : '追加しました');
        setModalOpen(false);
        await fetchData();
        if (!session.aborted && result.staffId) {
          setSearch('');
          if (editId === null) setCreatedStaff(result.staffId);
          select(result.staffId);
        }
    } catch (e) {
      if (!session.aborted) {
        showToast(getActionErrorMessage(e, '保存結果を確認できません。再送せず最新の名簿を確認してください。'), 'error');
        await fetchData();
      }
    } finally {
      busy.current = false;
      if (!session.aborted) setSaving(false);
    }
  };

  const handleOpenAdd = () => { setEditId(null); setEditFocus('basic'); setStaffName(''); setStaffPositions([]); setEmploymentType('常勤'); setWorkStyle('兼務'); setLinkedUserId(bindable?.id ?? 'none'); setModalOpen(true); };
  const handleOpenEdit = (staff: StaffData, section?: 'account') => {
    setEditId(staff.id);
    setEditFocus(section ?? 'basic');
    setStaffName(staff.name);
    setStaffPositions(staff.positions || []);
    setEmploymentType(EMPLOYMENT_TYPE_OPTIONS.includes(staff.employment_type as EmploymentType) ? staff.employment_type as EmploymentType : '常勤');
    setWorkStyle(WORK_STYLE_OPTIONS.includes(staff.work_style as WorkStyle) ? staff.work_style as WorkStyle : '兼務');
    setLinkedUserId(staff.user_id || bindable?.id || 'none');
    setModalOpen(true);
  };
  const handleDelete = async (id: string, name: string) => {
      if(!(await confirm({ title: 'スタッフの削除', message: `「${name}」さんを名簿から削除しますか？\n過去のシフトや記録は法定保存期間中そのまま保持されます。`, confirmText: '削除する', confirmColor: 'error' }))) return;
      try { await readActionResult(softDeleteStaff(currentOrg.id, id, 'スタッフ管理画面から削除')); showToast('削除しました'); select(''); fetchData(); } catch (e) { showToast(getActionErrorMessage(e, '削除に失敗しました'), 'error'); }
  };

  // 名簿のアーカイブは退職日やアカウントの所属を変更しない。
  const handleArchive = async (id: string, name: string) => {
      if (!(await confirm({
        title: '名簿から隠す',
        message: <>
          「{name}」さんをシフトと記録の担当者の候補から外します。過去の記録は残り、後から復元できます。
          <br />
          退職の場合は、アカウントの紐付けを解除する前に、最終在籍日と本人のアカウントを確認してください。
          退職日が未登録のまま非表示にすると、勤怠の締めや退職後の明細閲覧を保留します。
          <br />
          {currentOrg?.role === 'owner'
            ? <AppButton variant="text" href={'/app/staff/attendance?staff=' + encodeURIComponent(id)}>退職日と本人の連携を確認</AppButton>
            : '在籍期間は事業所のオーナーが設定できます。'}
        </>,
        confirmText: '非表示にする',
      }))) return;
      try { await readActionResult(setStaffArchived(currentOrg.id, id, true)); showToast('名簿から隠しました'); select(''); fetchData(); } catch (e) { showToast(getActionErrorMessage(e, '名簿の非表示に失敗しました'), 'error'); }
  };

  const handleRestore = async (id: string) => {
      try { await readActionResult(setStaffArchived(currentOrg.id, id, false)); showToast('復元しました'); fetchData(); } catch (e) { showToast(getActionErrorMessage(e, '復元に失敗しました'), 'error'); }
  };

  const handleAddPositionPreset = async () => {
      if (!currentOrg || !newPositionName.trim()) return;
      try {
          await readActionResult(saveStaffPositionPreset(currentOrg.id, newPositionName));
          setNewPositionName('');
          await fetchData();
          showToast('役職プリセットを追加しました');
      } catch (e) {
          showToast(getActionErrorMessage(e, '役職プリセットの追加に失敗しました'), 'error');
      }
  };

  const handleDeletePositionPreset = async (presetId: string) => {
      if (!currentOrg) return;
      try {
          await readActionResult(deleteStaffPositionPreset(currentOrg.id, presetId));
          await fetchData();
          showToast('役職プリセットを削除しました');
      } catch (e) {
          showToast(getActionErrorMessage(e, '役職プリセットの削除に失敗しました'), 'error');
      }
  };

  const activeStaff = staffList.filter(s => !s.archived_at);
  const archivedStaff = staffList.filter(s => s.archived_at);
  const term = search.normalize('NFKC').trim().toLowerCase();
  const visibleStaff = (showArchived ? staffList : activeStaff).filter(row =>
    !term || [row.name, row.employment_type, row.work_style, ...(row.positions ?? [])]
      .some(value => value?.normalize('NFKC').toLowerCase().includes(term)));
  const label = person ? distinctLabel(person, staffList) : '';

  // 在職スタッフの並び順を入れ替える（PDF・シフト・記録の表示順に反映される）
  const handleMove = async (index: number, dir: -1 | 1, button: HTMLButtonElement) => {
    const target = index + dir;
    if (!currentOrg || moving || index < 0 || target < 0 || target >= activeStaff.length) return;

    const reordered = [...activeStaff];
    [reordered[index], reordered[target]] = [reordered[target], reordered[index]];

    moveFocus.current = document.activeElement === button ? button : null;
    setMoving(true);
    try {
      await readActionResult(reorderStaffs(currentOrg.id, reordered.map(s => s.id)));
      setStaffPageData(prev => prev.staffList === staffList
        ? { ...prev, staffList: [...reordered, ...archivedStaff] }
        : prev);
    } catch {
      showToast('並び替えの保存に失敗しました', 'error');
    } finally {
      setMoving(false);
    }
  };

  function openRelated(href: string, kind: string, month: string, event: MouseEvent<HTMLElement>) {
    if (!person) return;
    const page = event.currentTarget.closest<HTMLElement>('[data-directory-scroll]');
    pendingStaffReturn = { scope, staffId: person.id, month, search, showArchived, returnFocus: kind,
      selectionPageScroll: selectionPageScroll.current,
      pageScroll: page?.scrollTop ?? 0, listScroll: page?.querySelector<HTMLElement>('[data-person-list]')?.scrollTop ?? 0,
      session: captureWorkspaceSession(), expires: Date.now() + 30 * 60_000 };
    event.preventDefault();
    router.push(href);
  }

  const list = <Stack spacing={1.5}>
    <Stack direction="row" alignItems="center" justifyContent="space-between" useFlexGap flexWrap="wrap" gap={1}>
      <Stack direction="row" alignItems="baseline" useFlexGap flexWrap="wrap" gap={1}>
        <Typography component="h2" variant="subtitle1">現場スタッフ名簿</Typography>
        <Typography role="status" variant="body2" color="text.secondary">{visibleStaff.length}名</Typography>
      </Stack>
      <AppButton startIcon={<AddIcon />} disabled={isFetching || !!loadError || saving} onClick={handleOpenAdd}
        variant="outlined">スタッフを追加</AppButton>
    </Stack>
    <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" gap={1.5}>
      <AppTextField label="氏名・役職・勤務形態で検索" type="search" value={search} sx={{ maxWidth: '26rem' }}
        onChange={e => setSearch(e.target.value)} />
      {!!archivedStaff.length && <SwitchField checked={showArchived} label="非表示の職員も表示"
        onChange={e => setShowArchived(e.target.checked)} />}
    </Stack>
    <Stack direction="row" gap={1} useFlexGap flexWrap="wrap" alignItems="center">
      <AppButton variant="text" intent="secondary" aria-expanded={ordering} onClick={() => setOrdering(!ordering)}>名簿の管理</AppButton>
      {ordering && <AppButton variant="outlined" intent="secondary" onClick={() => setOpenPositionDialog(true)}>役職プリセット</AppButton>}
      {currentOrg.role === 'owner' && !person && <AppButton variant="text" href="/app/staff/attendance">所属を管理</AppButton>}
    </Stack>
    {ordering && <Typography variant="body2" color="text.secondary">
      {term ? '表示順を変更するには検索をクリアしてください。' : '矢印で変えた順序はシフトやPDFに反映されます。'}
    </Typography>}
    {visibleStaff.length === 0 ? <Typography>{term ? '一致する職員がいません' : '登録がありません'}</Typography>
      : <Stack component="ul" sx={{ p: 0, '& > li + li': { borderTop: 1, borderColor: 'divider' }, listStyle: 'none' }}>
        {visibleStaff.map((staff, rowIndex) => {
          const activeIndex = activeStaff.indexOf(staff);
          const name = distinctLabel(staff, staffList);
          return <Stack key={staff.id} component="li" direction="row" alignItems="center" useFlexGap flexWrap="wrap">
            <AppButton variant="text" aria-label={name + 'の職員詳細'} data-person-row={staff.id}
              aria-pressed={selected === staff.id} onClick={() => {
                if (createdStaff !== staff.id) setCreatedStaff(null);
                select(staff.id);
              }} endIcon={<ChevronRightIcon />}>
              <Box component="span" sx={{ textAlign: 'left', flex: 1 }}>
                <Typography component="span" display="block">{name}</Typography>
                <Typography component="span" variant="body2" color="text.secondary">
                  {[staff.archived_at && '担当者候補に非表示', staff.positions?.join('・'), staff.employment_type,
                    !staff.user_id && 'アカウント未連携'].filter(Boolean).join(' ・ ') || '勤務形態未設定'}
                </Typography>
              </Box>
            </AppButton>
            {ordering && !term && activeIndex >= 0 && <Stack direction="row">
              <Tooltip title="上へ"><span><IconButton aria-label={staff.name + '（' + (rowIndex + 1) + '行目）を上へ'}
                disabled={moving || activeIndex === 0} data-move="true"
                onClick={event => handleMove(activeIndex, -1, event.currentTarget)}><ArrowUpwardIcon fontSize="small" /></IconButton></span></Tooltip>
              <Tooltip title="下へ"><span><IconButton aria-label={staff.name + '（' + (rowIndex + 1) + '行目）を下へ'}
                disabled={moving || activeIndex === activeStaff.length - 1} data-move="true"
                onClick={event => handleMove(activeIndex, 1, event.currentTarget)}><ArrowDownwardIcon fontSize="small" /></IconButton></span></Tooltip>
            </Stack>}
          </Stack>;
        })}
      </Stack>}
  </Stack>;

  return (
    <PageLayout>
      <InnerPageHeader title="職員・アカウント管理" titleComponent="h1" />
      <PeopleViewNavigation />
      <PageBody maxWidth={false} data-directory-scroll sx={{ container: 'staff / inline-size' }}>
        <Stack spacing={2}>
          {loadError != null ? <Alert severity="error" action={needsSignIn ? <RecoveryLogoutButton /> :
            <AppButton size="small" intent="secondary" onClick={() => void fetchData()}>名簿を再試行</AppButton>}>
            {needsSignIn ? 'スタッフ名簿を確認するには、再ログインしてください。' : 'スタッフ名簿を読み込めませんでした。'}
          </Alert> : isFetching ? <CircularProgress size={24} aria-label="名簿を読み込み中" /> : <>
            {linkAccount && !person && <Alert severity={bindable ? 'info' : 'warning'}>
              {bindable ? distinctLabel(bindable, accountList) + 'と紐付ける職員を選んでください。' : '未連携のアカウントを確認できません。'}
            </Alert>}
            {selected && !person && <Alert severity="warning">指定した職員を確認できません。名簿から選び直してください。</Alert>}
            <PeopleDirectory list={list} selected={person?.id ?? ''} title={label} compactList returnPosition={returned}
              returnFocusReady={currentOrg.role === 'owner' || targetedAccess !== null || access.error != null}
              onSelectionPageScroll={offset => { selectionPageScroll.current = offset; }} onClose={() => {
              setCreatedStaff(null);
              select('');
            }}>
              {access.error != null && <Alert severity="warning" action={<AppButton variant="text" onClick={access.refetch}>再試行</AppButton>}>
                勤怠と給与の担当範囲を確認できませんでした。
              </Alert>}
              {person && currentOrg.role !== 'owner' && !targetedAccess && !access.error &&
                <Typography role="status" color="text.secondary" variant="body2">この職員の勤怠・給与の担当範囲を確認中...</Typography>}
              {person && <StaffDetails key={person.id} org={currentOrg} staff={person} access={targetedAccess}
                newlyRegistered={createdStaff === person.id}
                membershipId={accountList.find(row => row.id === person.user_id)?.membershipId}
                onOpenRelated={openRelated} onEdit={section => handleOpenEdit(person, section)}
                onArchive={() => person.archived_at ? handleRestore(person.id) : handleArchive(person.id, person.name)}
                onDelete={() => handleDelete(person.id, person.name)} />}
            </PeopleDirectory>
          </>}
        </Stack>
      </PageBody>

      <AppDialog loading={saving} open={openModal} onClose={() => setModalOpen(false)} maxWidth="xs" title={editId ? 'スタッフの編集' : 'スタッフの追加'} actions={<><AppButton disabled={saving} variant="text" intent="secondary" onClick={() => setModalOpen(false)}>キャンセル</AppButton><AppButton loading={saving} onClick={handleSave} disabled={!staffName.trim()}>保存</AppButton></>}>
              <Stack spacing={3} pt={1}>
                <AppTextField autoFocus={editFocus === 'basic'} label="スタッフ名 (表示用)" value={staffName} onChange={e => setStaffName(e.target.value)} required />
                <SelectField value={employmentType} onChange={(value) => setEmploymentType(value as EmploymentType)} label="雇用形態" options={EMPLOYMENT_TYPE_OPTIONS.map((value) => ({ value, label: value }))} />
                <SelectField value={workStyle} onChange={(value) => setWorkStyle(value as WorkStyle)} label="専従・兼務" options={WORK_STYLE_OPTIONS.map((value) => ({ value, label: value }))} />
                <CreatableMultiSelectField
                    options={positionPresets.map((preset) => preset.name)}
                    value={staffPositions}
                    onChange={setStaffPositions}
                    label="役職 (複数可)"
                    placeholder="役職プリセットから選択"
                    helperText="候補から選択、または入力してEnterで追加"
                    maxSelections={20}
                />
                <SelectField autoFocus={editFocus === 'account'} value={linkedUserId} onChange={setLinkedUserId} label="紐付けるアカウント (任意)" options={[{ value: 'none', label: '紐付けない (転記・代理入力用)' }, ...accountList.map((account) => ({ value: account.id, label: distinctLabel(account, accountList) }))]} />
                <Typography variant="caption" color="text.secondary">
                    ※システムにログインして自分で記録をつけるヘルパーの場合は、その人の「アカウント」を紐付けてください。事務員が代わりに記録を打ち込むだけのスタッフの場合は「紐付けない」を選択してください。
                </Typography>
              </Stack>
      </AppDialog>

      <AppDialog open={openPositionDialog} onClose={() => setOpenPositionDialog(false)} maxWidth="xs" title="役職プリセット" actions={<AppButton variant="text" intent="secondary" onClick={() => setOpenPositionDialog(false)}>閉じる</AppButton>}>
          <Stack spacing={2} pt={1}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                  <AppTextField label="新しい役職" value={newPositionName} onChange={(e) => setNewPositionName(e.target.value)} />
                  <AppButton onClick={handleAddPositionPreset} disabled={!newPositionName.trim()}>追加</AppButton>
              </Stack>
              <Stack spacing={1}>
                  {positionPresets.map((preset) => (
                      <Box key={preset.id} sx={{ p: 1, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                          <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{preset.name}</Typography>
                          <IconButton size="small" color="error" aria-label={preset.name + 'を候補から外す'} onClick={() => handleDeletePositionPreset(preset.id)}><DeleteIcon fontSize="small" /></IconButton>
                      </Box>
                  ))}
                  {positionPresets.length === 0 && <Typography variant="body2" color="text.secondary" textAlign="center">役職プリセットがありません</Typography>}
              </Stack>
          </Stack>
      </AppDialog>
    </PageLayout>
  );
}
