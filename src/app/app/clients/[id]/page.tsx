'use client';
import { getActionErrorMessage, readActionResult } from '@/utils/actionResult';

import { useCallback, useContext, useEffect, useLayoutEffect, useState, useRef } from 'react';
import {
    Box, Typography, Stack,
    IconButton, Tooltip, Alert, CircularProgress, Divider,
    Tabs, Tab, List, ListItem, ListItemButton, ListItemText, ListItemIcon,
} from '@/components/ui/mui';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import ContentPasteIcon from '@mui/icons-material/ContentPaste';
import LibraryBooksIcon from '@mui/icons-material/LibraryBooks';
import PersonIcon from '@mui/icons-material/Person';

import Link from 'next/link';
import { checkManagementPermission } from '@/utils/permissions';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { useWorkspace } from '@/context/WorkspaceContext';
import { callGasApi } from '@/app/actions/gas';
import { DEFAULT_TEMPLATE, STANDARD_TEMPLATES, FormItem } from '@/constants/formTemplates';
import { convertSchemaToReadable, FormItem as HelperFormItem } from '../../../../utils/templateHelper';
import { useToast } from '@/components/ui/ToastProvider';
import { useConfirm } from '@/components/ui/ConfirmProvider';
import { AppButton, AppDialog, PageLayout, PageBody } from '@/components/ui';
import { useFetchData } from '@/hooks/useFetchData';
import {
    getClientAssignmentPermissionHints,
    saveClientAssignments,
    saveClientForm, appendClientFormCandidate,
    updateClientGoogleLink,
    type AssignmentPermissionHint,
} from '@/app/actions/clients';
import { FormDocumentCandidate } from '@/components/clients/FormDocumentCandidate';
import { FormBuilderTab } from '@/components/clients/FormBuilderTab';
import { IntegrationsTab } from '@/components/clients/IntegrationsTab';
import { AssignmentMcpCandidate } from '@/components/clients/AssignmentMcpCandidate';
import { inspectAssignmentCandidate } from '@/features/mcp/settingsCandidate';
import { StaffAssignmentTab } from '@/components/clients/StaffAssignmentTab';

import { assignmentKey, isFormSchema, loadSettings } from './clientSettings';
import { RecordMenuGuardContext, type RecordMenuTarget } from '@/context/RecordMenuGuard';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';

export default function ClientSettingsPage() {
    const { id: clientId } = useParams<{ id: string }>();
    const { currentOrg, userId, loading, workspaceSelectionPending } = useWorkspace();
    if (loading || workspaceSelectionPending) return <Box p={4}><CircularProgress /></Box>;
    if (!currentOrg || !clientId || !userId) return <Alert severity="error">事業所と利用者を確認してください。</Alert>;
    if (!checkManagementPermission(currentOrg.effectivePermissions, 'clients')) return <Alert severity="warning">利用者設定を表示できません。</Alert>;
    return <SettingsLoader key={JSON.stringify([userId, currentOrg.id, currentOrg.role, currentOrg.effectivePermissions, clientId])} orgId={currentOrg.id} clientId={clientId} />;
}

type Scope = { orgId: string; clientId: string };

function SettingsLoader({ orgId, clientId }: Scope) {
    const { data, loading, refetch } = useFetchData(() => loadSettings(orgId, clientId), null, true);
    if (loading) return <Box p={4}><CircularProgress /></Box>;
    if (!data) return (
        <Stack spacing={2} p={3}>
            <Alert severity="error">利用者設定を確認できませんでした。設定を変更せずに再試行してください。</Alert>
            <AppButton onClick={refetch}>再試行</AppButton>
            <Link href="/app/clients">利用者一覧に戻る</Link>
        </Stack>
    );
    return <SettingsEditor orgId={orgId} clientId={clientId} initial={data} />;
}

function SettingsEditor({ orgId, clientId, initial }: Scope & { initial: Awaited<ReturnType<typeof loadSettings>> }) {
    const router = useRouter();
    const params = useSearchParams();
    const showSetupWizard = params.get('setup') === '1';
    const { showToast } = useToast();
    const confirm = useConfirm();
    const { name: clientName, staffs: allStaffs, assignmentsBlocked } = initial;
    const [tabIndex, setTabIndex] = useState(() => params.get('tab') === 'assignments' ? 1 : 0);
    const [formItems, setFormItems] = useState<FormItem[]>(initial.schema);
    const [assignedStaffIds, setAssignedStaffIds] = useState(initial.ids);
    const [defaultTravelCosts, setDefaultTravelCosts] = useState(initial.costs);
    const [templateId, setTemplateId] = useState(initial.templateId);
    const [savedForm, setSavedForm] = useState(initial.newForm ? null : JSON.stringify(initial.schema));
    const [savedAssignments, setSavedAssignments] = useState(assignmentKey(initial.ids, initial.costs));
    const [assignmentCandidateAdopted, setAssignmentCandidateAdopted] = useState(false);
    const [assignmentCandidateNeedsReload, setAssignmentCandidateNeedsReload] = useState(false);
    const [savedTemplate, setSavedTemplate] = useState(initial.templateId.trim());
    const changedTabs = [savedForm !== JSON.stringify(formItems),
        savedAssignments !== assignmentKey(assignedStaffIds, defaultTravelCosts), savedTemplate !== templateId.trim()];
    const changed = changedTabs[tabIndex];
    // A displayed but unregistered default schema can be saved. It is not an
    // actual edit until changed, so simply viewing a new client does not warn.
    const unsaved = (savedForm ?? JSON.stringify(initial.schema)) !== JSON.stringify(formItems)
        || changedTabs[1] || changedTabs[2];
    const [message, setMessage] = useState<{ type: 'success' | 'error', text: string, preview?: boolean } | null>(null);
    useEffect(() => {
        if (message?.type !== 'success') return;
        const timeout = window.setTimeout(() => setMessage(null), 3000);
        return () => window.clearTimeout(timeout);
    }, [message]);
    const [openCopyDialog, setOpenCopyDialog] = useState(false);
    const [copyTab, setCopyTab] = useState(0);
    const [busy, setBusy] = useState<'save' | 'edit' | 'create' | null>(null);
    const locked = useRef(false);
    const active = useRef(false);
    useLayoutEffect(() => {
        active.current = true;
        return () => { active.current = false; };
    }, []);

    const menuGuard = useContext(RecordMenuGuardContext);
    const leaving = useRef(false);
    const blockLeave = useCallback((target: RecordMenuTarget) => {
        if (locked.current || leaving.current) return true;
        if (!unsaved) return false;
        leaving.current = true;
        const session = captureWorkspaceSession();
        void (async () => {
            try {
                const discard = await confirm({ title: '保存されていない設定があります',
                    message: '変更した設定を保存せずに移動しますか？', confirmText: '保存せず移動する', confirmColor: 'warning' });
                if (!discard || !active.current || session.aborted) return;
                if (typeof target === 'function') target();
                else router.push(target);
            } finally { leaving.current = false; }
        })();
        return true;
    }, [confirm, router, unsaved]);
    useLayoutEffect(() => menuGuard?.register(blockLeave, () => locked.current || leaving.current || unsaved), [menuGuard, blockLeave, unsaved]);
    useEffect(() => {
        if (!unsaved && !busy) return;
        const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
        window.addEventListener('beforeunload', beforeUnload);
        return () => window.removeEventListener('beforeunload', beforeUnload);
    }, [unsaved, busy]);

    const run = async (kind: NonNullable<typeof busy>, operation: () => Promise<void>) => {
        if (!active.current || locked.current) return;
        locked.current = true;
        setBusy(kind);
        setMessage(null);
        try {
            await operation();
        } catch (error) {
            if (!active.current) return;
            if (kind === 'edit') showToast('設定を反映できませんでした', 'error');
            else setMessage({ type: 'error', text: getActionErrorMessage(error, '設定を保存できませんでした') });
        } finally {
            locked.current = false;
            setBusy(null);
        }
    };

    const { data: permissionHints } = useFetchData(
        () => readActionResult(getClientAssignmentPermissionHints(orgId, clientId)), [] as AssignmentPermissionHint[], true);
    const { data: otherClients } = useFetchData(async () => {
        const { data, error } = await supabase.from('clients').select('id, name').eq('organization_id', orgId).neq('id', clientId);
        if (error) throw error;
        return data || [];
    }, [] as {id: string, name: string}[], true, () => showToast('コピー元利用者の取得に失敗しました', 'error'));

    const addField = (index: number) => {
        const newField: FormItem = { id: crypto.randomUUID(), label: '', type: 'checkbox', required: false, hasDetail: false };
        setFormItems((items) => [...items.slice(0, index), newField, ...items.slice(index)]);
        return newField.id;
    };
    const removeField = (index: number) => run('edit', async () => {
        if (!(await confirm({ message: 'この項目を削除しますか？', confirmText: '削除する', confirmColor: 'error' }))) return;
        const newItems = [...formItems];
        newItems.splice(index, 1);
        setFormItems(newItems);
    });
    const updateField = (index: number, key: keyof FormItem, value: FormItem[keyof FormItem]) => {
        setFormItems((items) => items.map((item, itemIndex) => itemIndex === index ? { ...item, [key]: value } : item));
    };
    const moveField = (index: number, direction: 'up' | 'down') => {
        if (direction === 'up' && index === 0) return;
        if (direction === 'down' && index === formItems.length - 1) return;
        const newItems = [...formItems];
        const targetIndex = direction === 'up' ? index - 1 : index + 1;
        [newItems[index], newItems[targetIndex]] = [newItems[targetIndex], newItems[index]];
        setFormItems(newItems);
    };
    const moveFieldTo = (index: number, targetIndex: number) => {
        if (index === targetIndex || targetIndex < 0 || targetIndex >= formItems.length) return;
        const newItems = [...formItems];
        const [item] = newItems.splice(index, 1);
        newItems.splice(targetIndex, 0, item);
        setFormItems(newItems);
    };

    // 選択肢はカンマ区切り文字列として保存する既存フォーマットを維持しつつ、行編集UIで扱えるようにする
    const getOptionsArray = (options?: string): string[] => (options ? options.split(',') : []);
    const updateOption = (index: number, optIndex: number, value: string) => {
        const opts = getOptionsArray(formItems[index].options);
        opts[optIndex] = value;
        updateField(index, 'options', opts.join(','));
    };
    const addOption = (index: number) => {
        const opts = getOptionsArray(formItems[index].options);
        opts.push('');
        updateField(index, 'options', opts.join(','));
    };
    const removeOption = (index: number, optIndex: number) => {
        const opts = getOptionsArray(formItems[index].options);
        opts.splice(optIndex, 1);
        updateField(index, 'options', opts.join(','));
    };
    const moveOption = (index: number, optIndex: number, direction: 'up' | 'down') => {
        const opts = getOptionsArray(formItems[index].options);
        const targetIndex = direction === 'up' ? optIndex - 1 : optIndex + 1;
        if (targetIndex < 0 || targetIndex >= opts.length) return;
        [opts[optIndex], opts[targetIndex]] = [opts[targetIndex], opts[optIndex]];
        updateField(index, 'options', opts.join(','));
    };

    const save = () => run('save', async () => {
        if (!changed || (tabIndex === 1 && (assignmentsBlocked || assignmentCandidateNeedsReload))) return;
        if (tabIndex === 0) {
            await readActionResult(saveClientForm(orgId, clientId, formItems));
            setSavedForm(JSON.stringify(formItems));
            setMessage({ type: 'success', text: 'フォーム設定を保存しました！' });
        } else if (tabIndex === 1) {
            if (assignmentCandidateAdopted) {
                const latest = await loadSettings(orgId, clientId);
                if (!active.current || latest.assignmentsBlocked || assignmentKey(latest.ids, latest.costs) !== savedAssignments) {
                    setAssignmentCandidateNeedsReload(true);
                    setMessage({ type: 'error', text: '担当設定が変わりました。画面を開き直して現在の担当を確認してください。' });
                    return;
                }
            }
            const costs = Object.fromEntries(assignedStaffIds
                .filter(id => defaultTravelCosts[id])
                .map(id => [id, Number(defaultTravelCosts[id])]));
            try {
                await readActionResult(saveClientAssignments(orgId, clientId, assignedStaffIds, costs));
                if (assignmentCandidateAdopted) {
                    const verified = await loadSettings(orgId, clientId);
                    if (!active.current) return;
                    if (verified.assignmentsBlocked || assignmentKey(verified.ids, verified.costs) !== assignmentKey(assignedStaffIds, defaultTravelCosts)) {
                        setAssignmentCandidateNeedsReload(true);
                        setMessage({ type: 'error', text: '候補の保存結果を照合できません。再送信せず、画面を開き直して現在の担当と交通費を確認してください。' });
                        return;
                    }
                }
            } catch (error) {
                if (assignmentCandidateAdopted) {
                    setAssignmentCandidateNeedsReload(true);
                    setMessage({ type: 'error', text: '候補の保存結果を照合できません。再送信せず、画面を開き直して現在の担当と交通費を確認してください。' });
                    return;
                }
                throw error;
            }
            setSavedAssignments(assignmentKey(assignedStaffIds, defaultTravelCosts));
            setAssignmentCandidateAdopted(false);
            setMessage({ type: 'success', text: '担当スタッフを更新しました！' });
        } else {
            await readActionResult(updateClientGoogleLink(orgId, clientId, { templateId }));
            setSavedTemplate(templateId.trim());
            setMessage({ type: 'success', text: 'テンプレートIDを保存しました' });
        }
    });

    // The unregistered settings preview uses generated comprehensive IDs;
    // ordinary record entry instead uses DEFAULT_TEMPLATE. Preserve that
    // actual default when registering the first document-derived additions.
    const candidateBase = savedForm === null ? DEFAULT_TEMPLATE : formItems;
    const appendCandidate = async (additions: FormItem[]) => {
        if (unsaved || busy || locked.current || !active.current) return false;
        let confirmed = false;
        const session = captureWorkspaceSession();
        await run('save', async () => {
            const expected = savedForm === null ? null : JSON.parse(savedForm) as FormItem[];
            const next = await readActionResult(appendClientFormCandidate(orgId, clientId, expected, additions));
            if (!active.current || session.aborted || next.clientId!==clientId || next.addedCount!==additions.length || !isFormSchema(next.schema)) return;
            setFormItems(next.schema);
            setSavedForm(JSON.stringify(next.schema));
            setMessage({ type: 'success', text: `この利用者のフォームに${next.addedCount}件を追加し、保存結果を確認しました` });
            confirmed = true;
        });
        return confirmed;
    };

    const handleCopy = (sourceType: 'standard' | 'client', sourceId: string) => run('edit', async () => {
        if (!(await confirm({ message: '現在の設定はすべて上書きされます。よろしいですか？' }))) return;

        if (!active.current) return;
        let newSchema: FormItem[] = [];
        if (sourceType === 'standard') {
            const tmpl = STANDARD_TEMPLATES.find(t => t.key === sourceId);
            if (tmpl) newSchema = tmpl.schema;
        } else {
            const { data: template, error } = await supabase.from('form_templates').select('schema').eq('client_id', sourceId).maybeSingle();
            if (!active.current) return;
            if (!error && template && isFormSchema(template.schema)) {
                newSchema = template.schema;
            }
        }

        if (newSchema.length > 0) {
            const copiedItems = newSchema.map(item => ({ ...item, id: crypto.randomUUID() }));
            setFormItems(copiedItems);
            setOpenCopyDialog(false);
            setMessage({ type: 'success', text: '設定を反映しました', preview: true });
        } else {
            showToast('テンプレートの取得に失敗しました', 'error');
        }
    });

    const handleCreateTemplate = () => run('create', async () => {
        if (templateId && !(await confirm({ message: '既にテンプレートIDが入力されています。新しく作成して上書きしますか？' }))) return;
        if (!active.current) return;
        const [org, client] = await Promise.all([
            supabase.from('organizations').select('google_folder_id').eq('id', orgId).single(),
            supabase.from('clients').select('google_folder_id').eq('id', clientId).eq('organization_id', orgId).single(),
        ]);
        if (!active.current) return;
        const { data: orgData } = org;
        const { data: clientData } = client;
        if (org.error || client.error || !clientData || !orgData || clientData.google_folder_id === undefined) {
            setMessage({ type: 'error', text: 'フォルダ情報を取得できませんでした' });
            return;
        }
        if (!orgData.google_folder_id) {
            setMessage({ type: 'error', text: '事業所のGoogleドライブ連携が設定されていません。「事業所設定」から連携を行ってください。' });
            return;
        }
        const folderRes = await readActionResult(callGasApi({
            action: 'manage_client_folder',
            organizationId: orgId,
            clientId,
            orgFolderId: orgData.google_folder_id,
            clientName: clientName,
            currentFolderId: clientData?.google_folder_id
        }));
        if (!active.current) return;
        if (folderRes.folderId && folderRes.folderId !== clientData?.google_folder_id) {
            await readActionResult(updateClientGoogleLink(orgId, clientId, { folderId: folderRes.folderId }));
        }
        if (!active.current) return;
        const readableSchema = convertSchemaToReadable(formItems);
        const createRes = await readActionResult(callGasApi({
            action: 'create_template_doc',
            organizationId: orgId,
            clientId,
            folderId: folderRes.folderId,
            clientName: clientName,
            schema: readableSchema
        }));
        if (!active.current) return;
        if (createRes.status === 'success' && createRes.docId && createRes.docUrl) {
            setTemplateId(createRes.docId);
            await readActionResult(updateClientGoogleLink(orgId, clientId, { templateId: createRes.docId }));
            if (!active.current) return;
            setSavedTemplate(createRes.docId);
            setMessage({ type: 'success', text: 'テンプレートを作成し、連携しました！別タブで開きます。' });
            window.open(createRes.docUrl, '_blank');
        } else {
            throw new Error('テンプレート作成に失敗しました');
        }
    });

    const copyTag = (text: string) => {
        navigator.clipboard.writeText(text);
        showToast(`コピーしました: ${text}`);
    };

    // UI用: スキーマを日本語化してリスト表示用に加工
    const renderTagList = () => {
        const readableItems = convertSchemaToReadable(formItems);
        const groups: { title: string, items: HelperFormItem[] }[] = [];
        let currentGroup = { title: '基本・その他', items: [] as HelperFormItem[] };

        readableItems.forEach(item => {
            if (item.type === 'section') {
                if (currentGroup.items.length > 0) groups.push(currentGroup);
                currentGroup = { title: item.label, items: [] };
            } else {
                currentGroup.items.push(item);
            }
        });
        if (currentGroup.items.length > 0) groups.push(currentGroup);

        return groups;
    };

    // 全タグを一括コピーする機能
    const handleCopyAllTags = () => {
        const groups = renderTagList();
        let allTagsText = "";
        
        groups.forEach(group => {
            allTagsText += `\n■ ${group.title}\n`;
            group.items.forEach((item: HelperFormItem) => {
                if (['checkbox', 'text', 'number', 'time'].includes(item.type)) {
                    allTagsText += `${item.label}: {{${item.id}}}\n`;
                    if (item.hasDetail) allTagsText += `  └ 詳細: {{${item.id}_詳細}}\n`;
                } else if (['multicheckbox', 'select'].includes(item.type)) {
                    allTagsText += `▼ ${item.label}\n`;
                    const options = item.options?.split(',') || [];
                    options.forEach((opt: string) => {
                        // ★修正ポイント: フォーマットを「項目名: {{タグ}}」に変更
                        allTagsText += `${opt.trim()}: {{${item.id}_${opt.trim()}}}  `;
                    });
                    allTagsText += "\n";
                    if (item.hasDetail) allTagsText += `  (詳細/他: {{${item.id}_詳細}})\n`;
                }
            });
        });
        
        allTagsText += "\n■ 共通項目\n";
        ['利用者名', '担当ヘルパー名', '開始日付', '開始時刻', '終了日付', '終了時刻', 'サービス時間', '移動時間'].forEach(key => {
            allTagsText += `${key}: {{${key}}}\n`;
        });

        navigator.clipboard.writeText(allTagsText);
        showToast("全てのタグをコピーしました");
    };

    return (
        <PageLayout>
            <PageBody maxWidth={false}>
                <Stack direction="row" alignItems="center" spacing={1} mb={1}>
                    <Tooltip title="利用者一覧に戻る"><span><IconButton component={Link} href="/app/clients" prefetch={false} aria-label="利用者一覧に戻る" disabled={!!busy}
                        onClick={event => {
                            if (event.button === 0 && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && blockLeave('/app/clients')) event.preventDefault();
                        }}>
                        <ArrowBackIcon />
                    </IconButton></span></Tooltip>
                    <Box sx={{ minWidth: 0 }}>
                        <Typography variant="body2" color="text.secondary">利用者設定</Typography>
                        <Typography component="h1" variant="h5" sx={{ fontSize: '1.125rem', fontWeight: 500, overflowWrap: 'anywhere' }}>{clientName} 様</Typography>
                    </Box>
                </Stack>
                <Tabs aria-label="利用者設定" value={tabIndex} onChange={(_, v) => { if (!busy) { setTabIndex(v); setMessage(null); } }}
                    variant="scrollable" allowScrollButtonsMobile sx={{ borderBottom: 1, borderColor: 'divider', mb: 2 }}>
                    <Tab label="記録フォーム" id="client-settings-tab-0" aria-controls="client-settings-panel-0" />
                    <Tab label="担当スタッフ" id="client-settings-tab-1" aria-controls="client-settings-panel-1" />
                    <Tab label="帳票・連携" id="client-settings-tab-2" aria-controls="client-settings-panel-2" />
                </Tabs>
                <Box inert={!!busy} sx={{ minWidth: 0, maxWidth: tabIndex === 0 ? '72rem' : '58rem' }}>
                {message && (message.type === 'error' || !changed || message.preview) && <Alert severity={message.type} sx={{ mb: 3 }}>{message.text}</Alert>}
                {showSetupWizard && (
                    <Alert
                        severity="info"
                        sx={{ mb: 3 }}
                        action={<AppButton variant="text" size="small" onClick={() => router.replace(`/app/clients/${clientId}`)}>完了</AppButton>}
                    >
                        利用者を追加しました。利用する機能に合わせて必要な設定を行ってください。
                    </Alert>
                )}

                <Box role="tabpanel" id="client-settings-panel-0" aria-labelledby="client-settings-tab-0" hidden={tabIndex !== 0}>
                {tabIndex === 0 && (
                    <>
                    <FormDocumentCandidate base={candidateBase} unregistered={savedForm===null} disabled={unsaved || Boolean(busy)} onSave={appendCandidate}/>
                    <FormBuilderTab
                        formItems={formItems}
                        onOpenCopy={() => { setOpenCopyDialog(true); setCopyTab(0); }}
                        onAddField={addField}
                        onRemoveField={removeField}
                        onUpdateField={updateField}
                        onMoveField={moveField}
                        onMoveFieldTo={moveFieldTo}
                        getOptions={getOptionsArray}
                        onUpdateOption={updateOption}
                        onAddOption={addOption}
                        onRemoveOption={removeOption}
                        onMoveOption={moveOption}
                    />
                    </>
                )}
                </Box>
                <Box role="tabpanel" id="client-settings-panel-1" aria-labelledby="client-settings-tab-1" hidden={tabIndex !== 1}>
                {tabIndex === 1 && (assignmentsBlocked ? (
                    <Alert severity="warning">現在の担当者一覧では確認できない割当があります。既存の割当を保護するため、担当スタッフの変更・保存を保留しています。記録フォームと帳票・連携は設定できます。</Alert>
                ) : (
                    <>
                    <AssignmentMcpCandidate context={{organizationId:orgId,clientId,staff:allStaffs,ids:assignedStaffIds,costs:defaultTravelCosts}}
                        disabled={unsaved || Boolean(busy) || assignmentCandidateNeedsReload} onAdopt={raw => {
                            if (unsaved || busy || locked.current || !active.current || assignmentCandidateNeedsReload) throw Error('現在の設定を確認してください。');
                            const plan = inspectAssignmentCandidate(raw,{organizationId:orgId,clientId,staff:allStaffs,ids:assignedStaffIds,costs:defaultTravelCosts});
                            setAssignedStaffIds(plan.ids); setDefaultTravelCosts(plan.costs); setAssignmentCandidateAdopted(true);
                        }} />
                    <StaffAssignmentTab
                        allStaffs={allStaffs}
                        assignedStaffIds={assignedStaffIds}
                        setAssignedStaffIds={setAssignedStaffIds}
                        defaultTravelCosts={defaultTravelCosts}
                        setDefaultTravelCosts={setDefaultTravelCosts}
                        permissionHints={permissionHints}
                    />
                    </>
                ))}
                </Box>
                <Box role="tabpanel" id="client-settings-panel-2" aria-labelledby="client-settings-tab-2" hidden={tabIndex !== 2}>
                {tabIndex === 2 && (
                    <IntegrationsTab
                        templateId={templateId}
                        setTemplateId={setTemplateId}
                        isCreatingTemplate={busy === 'create'}
                        hasFormItems={formItems.length > 0}
                        onCreateTemplate={handleCreateTemplate}
                        onCopyAllTags={handleCopyAllTags}
                        onCopyTag={copyTag}
                        tagGroups={renderTagList()}
                    />
                )}
                </Box>
            </Box>

            </PageBody>
            <Box sx={{ px: { xs: 1.5, sm: 2, md: 3 }, py: 1.5, borderTop: 1, borderColor: 'divider', display: 'flex', justifyContent: 'flex-start',
                bgcolor: 'background.paper', flexShrink: 0 }}>
                <AppButton onClick={save} loading={busy === 'save'} disabled={!!busy || !changed || (tabIndex === 1 && (assignmentsBlocked || assignmentCandidateNeedsReload))}
                    sx={{ width: { xs: '100%', sm: 'auto' }, minWidth: { sm: '12rem' } }}>
                    {busy === 'save' ? '保存中...' : '設定を保存'}
                </AppButton>
            </Box>

            <AppDialog open={openCopyDialog} onClose={() => { if (!busy) setOpenCopyDialog(false); }} maxWidth="sm" title="記録項目の設定を読み込む" contentSx={{ p: 0 }} actions={<AppButton variant="text" intent="secondary" disabled={!!busy} onClick={() => setOpenCopyDialog(false)}>キャンセル</AppButton>}>
                    <Tabs 
                        value={copyTab} 
                        onChange={(_, v) => setCopyTab(v)} 
                        variant="fullWidth" 
                        sx={{ borderBottom: 1, borderColor: 'divider' }}
                    >
                        <Tab icon={<LibraryBooksIcon />} label="標準テンプレート" />
                        <Tab icon={<PersonIcon />} label="他の利用者からコピー" />
                    </Tabs>

                    <Box sx={{ p: 2, minHeight: 300 }}>
                        {copyTab === 0 && (
                            <Stack spacing={2}>
                                <Typography variant="body2" color="text.secondary">
                                    用途に合わせて標準的な記録項目セットを一括反映します。<br/>
                                    反映後、自由に項目の追加・削除が可能です。
                                </Typography>
                                <List sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider' }}>
                                    {STANDARD_TEMPLATES.map((tmpl, index) => (
                                        <div key={tmpl.key}>
                                            <ListItem disablePadding>
                                                <ListItemButton sx={{ minHeight: 56, '&.Mui-focusVisible': { outlineOffset: -3 } }} onClick={() => handleCopy('standard', tmpl.key)}>
                                                    <ListItemIcon>
                                                        <ContentPasteIcon color="primary" />
                                                    </ListItemIcon>
                                                    <ListItemText 
                                                        primary={<Typography>{tmpl.name}</Typography>}
                                                        secondary={tmpl.description} 
                                                    />
                                                </ListItemButton>
                                            </ListItem>
                                            {index < STANDARD_TEMPLATES.length - 1 && <Divider />}
                                        </div>
                                    ))}
                                </List>
                            </Stack>
                        )}

                        {copyTab === 1 && (
                            <Stack spacing={2}>
                                <Typography variant="body2" color="text.secondary">
                                    同じ事業所内の他の利用者の設定をコピーします。
                                </Typography>
                                {otherClients.length === 0 ? (
                                    <Alert severity="info">他に登録されている利用者がいません</Alert>
                                ) : (
                                    <List sx={{ bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider' }}>
                                        {otherClients.map((client, index) => (
                                            <div key={client.id}>
                                                <ListItem disablePadding>
                                                    <ListItemButton sx={{ minHeight: 56, '&.Mui-focusVisible': { outlineOffset: -3 } }} onClick={() => handleCopy('client', client.id)}>
                                                        <ListItemIcon>
                                                            <PersonIcon color="secondary" />
                                                        </ListItemIcon>
                                                        <ListItemText primary={client.name} />
                                                    </ListItemButton>
                                                </ListItem>
                                                {index < otherClients.length - 1 && <Divider />}
                                            </div>
                                        ))}
                                    </List>
                                )}
                            </Stack>
                        )}
                    </Box>
            </AppDialog>
        </PageLayout>
    );
}
