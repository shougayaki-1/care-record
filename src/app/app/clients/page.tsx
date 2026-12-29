'use client';
import { getActionErrorMessage, readActionResult } from '@/utils/actionResult';

import { useEffect, useRef, useState } from 'react';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { useFetchData } from '@/hooks/useFetchData';
import { Alert, Box, IconButton, Stack, Tooltip } from '@/components/ui/mui';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import SettingsIcon from '@mui/icons-material/Settings';
import DeleteIcon from '@mui/icons-material/Delete';
import ArchiveIcon from '@mui/icons-material/Archive';
import UnarchiveIcon from '@mui/icons-material/Unarchive';
import PeopleIcon from '@mui/icons-material/People';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { useWorkspace } from '@/context/WorkspaceContext';
import { useToast } from '@/components/ui/ToastProvider';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { AppButton, AppDialog, AppTextField, DataTable, PageBody, PageHeader, PageLayout, StatusChip, SwitchField, TablePageSkeleton } from '@/components/ui';
import { createClient, setClientArchived, softDeleteClient, updateClientName } from '@/app/actions/clients';

type Client = {
    id: string;
    name: string;
    created_at: string;
    archived_at: string | null;
    assignments: { staff_id: string }[];
};

const PAGE_SIZE = 20;
type ReturnHint = {
  userId: string; organizationId: string; query: string; showArchived: boolean;
  id: string; index: number; expires: number; session: AbortSignal;
};
// In-memory only. Never include search terms or names in navigation metadata.
let pending: ReturnHint | undefined;

export default function ClientsPage() {
  const { currentOrg, userId, loading: wsLoading } = useWorkspace();
  if (wsLoading || !currentOrg) return <TablePageSkeleton />;
  return <ClientList key={`${userId}:${currentOrg.id}`} organizationId={currentOrg.id} userId={userId} />;
}

function ClientList({ organizationId, userId }: { organizationId: string; userId: string | null }) {
  const router = useRouter();
  const { showToast } = useToast();
  const confirm = useConfirm();
  
  const [origin, setOrigin] = useState(() => pending && pending.organizationId === organizationId
    && pending.userId === userId && !pending.session.aborted && pending.expires > Date.now() ? pending : undefined);
  useEffect(() => { pending = undefined; }, []);
  const [showArchived, setShowArchived] = useState(origin?.showArchived ?? false);
  const [search, setSearch] = useState(origin?.query ?? '');
  const [page, setPage] = useState(0);
  const rows = useRef<HTMLDivElement>(null);
  const restored = useRef(false);
  
  const [openAdd, setOpenAdd] = useState(false);
  const [newName, setNewName] = useState('');
  
  const [openEdit, setOpenEdit] = useState(false);
  const [editId, setEditId] = useState('');
  const [editName, setEditName] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);

  const { data: clients, setData: setClients, error, loading, refetch } = useFetchData<Client[] | null>(
    async () => {
      let query = supabase
        .from('clients')
        .select('id, name, created_at, archived_at, assignments(staff_id)')
        .eq('organization_id', organizationId)
        .is('deleted_at', null)
        .order('created_at', { ascending: false });
      
      // アーカイブフィルタ
      if (!showArchived) {
          query = query.is('archived_at', null);
      }
      
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []).map((client) => ({
        ...client,
        assignments: client.assignments.filter((assignment) => assignment.staff_id !== null) as { staff_id: string }[],
      }));
    }, null, true, undefined, String(showArchived),
  );

  const handleAddClient = async () => {
    if (!newName.trim() || !clients) return;
    setIsSubmitting(true);
    try {
      const data = await readActionResult(createClient(organizationId, newName));
      setClients(current => current && !current.some(client => client.id === data.id)
        ? [{ ...data, assignments: [] }, ...current] : current);
      setOpenAdd(false);
      setNewName('');
      showToast('登録しました');
      router.push(`/app/clients/${data.id}?setup=1`);
    } catch (error) { 
        console.error(error); 
        showToast(getActionErrorMessage(error, '登録に失敗しました'), 'error');
    } finally { 
        setIsSubmitting(false); 
    }
  };

  const handleOpenEdit = (client: Client) => { setEditId(client.id); setEditName(client.name); setOpenEdit(true); };

  const handleUpdateClient = async () => {
      if (!editName.trim() || !clients) return;
      setIsSubmitting(true);
      try {
          const result = await readActionResult(updateClientName(organizationId, editId, editName));
          setClients(current => current?.map(c => c.id === editId ? { ...c, name: result.name } : c) ?? null);
          setOpenEdit(false);
          showToast('更新しました');
      } catch (error) { 
          console.error(error); 
          showToast(getActionErrorMessage(error, '更新に失敗しました'), 'error');
      } finally { 
          setIsSubmitting(false); 
      }
  };

  const handleArchive = async (id: string, isArchive: boolean) => {
      try {
          await readActionResult(setClientArchived(organizationId, id, isArchive));
          
          showToast(isArchive ? '通常の一覧から非表示にしました（アーカイブ）' : '通常の一覧に再表示しました');
          void refetch();
      } catch(e) { 
          console.error(e);
          showToast(getActionErrorMessage(e, 'エラーが発生しました'), 'error');
      }
  };

  const handleDelete = async (id: string) => {
      if(!(await confirm({ title: '利用者を削除状態にする', message: 'この利用者を削除状態にしますか？\nアーカイブ一覧からも外れます。介護記録は保持期間中そのまま保存されます。', confirmText: '削除状態にする', confirmColor: 'error' }))) return;
      try {
          await readActionResult(softDeleteClient(organizationId, id, '利用者管理画面から削除'));
          showToast('削除状態にしました');
          void refetch();
      } catch(e) { 
          console.error(e);
          const message = getActionErrorMessage(e, '削除状態にできませんでした。権限などを確認してください。');
          showToast(message === '完全削除の前に利用者をアーカイブしてください'
            ? '削除状態にする前に利用者をアーカイブしてください' : message, 'error');
      }
  };

  const term = search.trim().normalize('NFKC').toLowerCase();
  const matches = (clients ?? []).filter(client => !term || client.name.normalize('NFKC').toLowerCase().includes(term));
  const previous = origin ? matches.findIndex(row => row.id === origin.id) : -1;
  const target = previous >= 0 ? previous : Math.min(origin?.index ?? 0, matches.length - 1);
  const last = Math.max(0, Math.ceil(matches.length / PAGE_SIZE) - 1);
  const current = origin ? Math.max(0, Math.floor(target / PAGE_SIZE)) : Math.min(last, page);
  const start = current * PAGE_SIZE;
  const visible = matches.slice(start, start + PAGE_SIZE);
  useEffect(() => {
    if (!origin || restored.current || loading || !clients || error) return;
    restored.current = true;
    const container = rows.current;
    const row = container?.querySelectorAll<HTMLElement>('[data-client-row]')[target - start];
    (row ?? container)?.focus();
  }, [origin, loading, clients, error, target, start]);

  const handleGoSettings = (id: string) => {
    if (userId) {
      pending = { organizationId, userId, query: search, showArchived, id, index: matches.findIndex(row => row.id === id),
        expires: Date.now() + 30 * 60 * 1000, session: captureWorkspaceSession() };
    }
    router.push(`/app/clients/${id}`);
  };

  return (
    <PageLayout>
      <PageBody>
        <PageHeader
          title={<Stack direction="row" alignItems="center" gap={1}><PeopleIcon color="action" />利用者管理</Stack>}
          actions={<>
            <SwitchField checked={showArchived} onChange={e => {
              setClients(null);
              setPage(0);
              setOrigin(undefined);
              setShowArchived(e.target.checked);
            }} label="アーカイブを表示" />
            <AppButton disabled={loading || !clients || error != null} startIcon={<AddIcon />} onClick={() => setOpenAdd(true)}>
              新規登録
            </AppButton>
          </>}
        />

        <AppTextField type="search" label="氏名で検索" value={search} size="small" margin="normal"
          onChange={e => { setSearch(e.target.value); setPage(0); setOrigin(undefined); }} />
        {error != null ? (
          <Stack spacing={2} alignItems="flex-start">
            <Alert severity="error">利用者一覧の取得に失敗しました。</Alert>
            <AppButton intent="secondary" onClick={() => void refetch()}>再試行</AppButton>
          </Stack>
        ) : loading || !clients ? (
          <Box role="status">利用者一覧を読み込み中です。</Box>
        ) : <Box ref={rows} tabIndex={-1}>
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" mb={1}>
            <Box role="status">{matches.length ? `全${matches.length}件中 ${start + 1}〜${start + visible.length}件` : '0件'}</Box>
            {last > 0 && <>
              <AppButton intent="secondary" variant="outlined" disabled={!current} onClick={() => { setOrigin(undefined); setPage(current - 1); }}>前へ</AppButton>
              <AppButton intent="secondary" variant="outlined" disabled={current === last} onClick={() => { setOrigin(undefined); setPage(current + 1); }}>次へ</AppButton>
            </>}
          </Stack>
          <DataTable
          rows={visible}
          getRowKey={(client) => client.id}
          getRowSx={(client) => ({ opacity: client.archived_at ? 0.6 : 1, bgcolor: client.archived_at ? 'background.subtle' : 'inherit' })}
          emptyTitle={term ? '該当する利用者がいません' : '利用者が登録されていません'}
          mobileCardRender={(client) => (
            <Box tabIndex={-1} data-client-row={client.id} sx={{ px: 1.5, opacity: client.archived_at ? 0.6 : 1, bgcolor: client.archived_at ? 'background.subtle' : 'background.paper' }}>
              <Stack spacing={1.25}>
                <Box display="flex" justifyContent="space-between" alignItems="flex-start" gap={1}>
                  <Box sx={{ minWidth: 0 }}>
                    <Stack direction="row" alignItems="center" gap={1}>
                      <PeopleIcon color="action" fontSize="small" />
                      <Box sx={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{client.name}</Box>
                    </Stack>
                  </Box>
                  {client.archived_at ? <StatusChip label="アーカイブ" /> : <StatusChip label="有効" tone="success" />}
                </Box>
                <Box display="flex" justifyContent="space-between" alignItems="center" gap={1}>
                  {client.assignments.length === 0
                    ? <StatusChip label="⚠️ 担当未設定" tone="warning" />
                    : <Box sx={{ fontSize: '0.875rem', color: 'text.secondary' }}>担当者 {client.assignments.length}名</Box>
                  }
                </Box>
                <Stack direction="row" justifyContent="flex-end" spacing={0.5} useFlexGap flexWrap="wrap">
                  {!client.archived_at && (
                    <>
                      <Tooltip title="氏名を編集"><IconButton size="small" onClick={() => handleOpenEdit(client)}><EditIcon fontSize="small" /></IconButton></Tooltip>
                      <Tooltip title="詳細設定"><IconButton size="small" color="primary" onClick={() => handleGoSettings(client.id)}><SettingsIcon fontSize="small" /></IconButton></Tooltip>
                    </>
                  )}
                  {client.archived_at ? (
                    <>
                      <Tooltip title="通常の一覧に再表示する"><IconButton size="small" onClick={() => handleArchive(client.id, false)}><UnarchiveIcon /></IconButton></Tooltip>
                      <Tooltip title="削除状態にする"><IconButton size="small" color="error" onClick={() => handleDelete(client.id)}><DeleteIcon /></IconButton></Tooltip>
                    </>
                  ) : (
                    <Tooltip title="通常の一覧から非表示にする"><IconButton size="small" onClick={() => handleArchive(client.id, true)}><ArchiveIcon /></IconButton></Tooltip>
                  )}
                </Stack>
              </Stack>
            </Box>
          )}
          columns={[
            { key: 'name', header: '利用者氏名', render: (client) => <Box tabIndex={-1} data-client-row={client.id}>{client.name}</Box> },
            { key: 'status', header: '状態', render: (client) => client.archived_at ? <StatusChip label="アーカイブ" /> : <StatusChip label="有効" tone="success" /> },
            { key: 'assignments', header: '担当者数', render: (client) =>
                client.assignments.length === 0
                  ? <StatusChip label="⚠️ 担当未設定" tone="warning" />
                  : <>{client.assignments.length}名</>
            },
            { key: 'actions', header: '操作', align: 'right', render: (client) => (
                        <Stack direction="row" justifyContent="flex-end" spacing={1}>
                            {!client.archived_at && (
                                <>
                                    <Tooltip title="氏名を編集"><IconButton size="small" onClick={() => handleOpenEdit(client)}><EditIcon fontSize="small" /></IconButton></Tooltip>
                                    <Tooltip title="詳細設定"><IconButton size="small" color="primary" onClick={() => handleGoSettings(client.id)}><SettingsIcon fontSize="small" /></IconButton></Tooltip>
                                </>
                            )}
                            
                            {client.archived_at ? (
                                <>
                                    <Tooltip title="通常の一覧に再表示する"><IconButton size="small" onClick={() => handleArchive(client.id, false)}><UnarchiveIcon /></IconButton></Tooltip>
                                    <Tooltip title="削除状態にする"><IconButton size="small" color="error" onClick={() => handleDelete(client.id)}><DeleteIcon /></IconButton></Tooltip>
                                </>
                            ) : (
                                <Tooltip title="通常の一覧から非表示にする"><IconButton size="small" onClick={() => handleArchive(client.id, true)}><ArchiveIcon /></IconButton></Tooltip>
                            )}
                        </Stack>
            )},
          ]}
          />
        </Box>}
      </PageBody>

      <AppDialog open={openAdd} onClose={() => setOpenAdd(false)} title="利用者の追加" actions={<><AppButton variant="text" intent="secondary" onClick={() => setOpenAdd(false)}>キャンセル</AppButton><AppButton loading={isSubmitting} onClick={handleAddClient}>登録</AppButton></>}>
        <AppTextField autoFocus margin="dense" label="利用者氏名" value={newName} onChange={(e) => setNewName(e.target.value)} />
      </AppDialog>

      <AppDialog open={openEdit} onClose={() => setOpenEdit(false)} title="利用者名の変更" actions={<><AppButton variant="text" intent="secondary" onClick={() => setOpenEdit(false)}>キャンセル</AppButton><AppButton loading={isSubmitting} onClick={handleUpdateClient}>保存</AppButton></>}>
        <AppTextField autoFocus margin="dense" label="利用者氏名" value={editName} onChange={(e) => setEditName(e.target.value)} />
      </AppDialog>
    </PageLayout>
  );
}
