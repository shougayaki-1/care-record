// @vitest-environment jsdom
//
// Regression test for PR B: a failure of the (throwing) permission-hints Server
// Action must not discard the core client data that loaded successfully.
// Before the fix, getClientAssignmentPermissionHints lived inside the same
// Promise.all as the non-throwing supabase queries, so its rejection rejected the
// whole batch and the client name was silently dropped (catch → console.error).

import { act, fireEvent, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/components/clients/FormBuilderTab', () => ({ FormBuilderTab: ({ formItems, onAddField, onRemoveField }: {
  formItems: unknown[]; onAddField: (i: number) => void; onRemoveField: (i: number) => void;
}) => <>
  <button onClick={() => onAddField(0)}>追加</button>
  <button onClick={() => onRemoveField(0)}>削除</button>
  <span>項目数{formItems.length}</span>
</> }));
vi.mock('@/components/clients/IntegrationsTab', () => ({ IntegrationsTab: ({ templateId, setTemplateId }: { templateId: string; setTemplateId: (id: string) => void }) =>
  <input aria-label="連携ID" value={templateId} onChange={e => setTemplateId(e.target.value)} /> }));
vi.mock('@/components/clients/StaffAssignmentTab', () => ({ StaffAssignmentTab: ({ setAssignedStaffIds }: { setAssignedStaffIds: (ids: string[]) => void }) =>
  <button onClick={() => setAssignedStaffIds(['staff'])}>担当追加</button> }));

const mocks = vi.hoisted(() => ({
  params: { id: 'client-1' },
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn() },
  responses: {} as Record<string, unknown>,
  workspace: { userId: "actor", currentOrg: { id: 'org-1', role: 'owner', effectivePermissions: { management: { clients: true } } }, loading: false },
  toast: { showToast: vi.fn() },
  confirm: vi.fn(),
}));
const searchParams = new URLSearchParams('');
vi.mock('next/navigation', () => ({
  useParams: () => mocks.params,
  useRouter: () => mocks.router,
  useSearchParams: () => searchParams,
}));
vi.mock('@/context/WorkspaceContext', () => ({ useWorkspace: () => mocks.workspace }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => mocks.toast }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => mocks.confirm }));
afterEach(cleanup);
vi.mock('@/app/actions/gas', () => ({ callGasApi: vi.fn() }));

// The permission-hints Server Action rejects (permission denial / DB error).
vi.mock('@/app/actions/clients', () => ({
  getClientAssignmentPermissionHints: vi.fn().mockRejectedValue(new Error('permission hints failed')),
  saveClientAssignments: vi.fn(),
  saveClientForm: vi.fn(),
  updateClientGoogleLink: vi.fn(),
}));

vi.mock('@/lib/supabase', () => {
  const respond = (table: string) => {
    if (table in mocks.responses) return Promise.resolve(mocks.responses[table]);
    if (table === 'clients') return Promise.resolve({ data: { name: 'テスト太郎', google_template_id: null }, error: null });
    if (table === 'form_templates') return Promise.resolve({ data: null, error: null });
    if (table === 'staffs') return Promise.resolve({ data: [], error: null, count: 0 });
    if (table === 'assignments') return Promise.resolve({ data: [], error: null, count: 0 });
    return Promise.resolve({ data: null, error: null });
  };
  const from = (table: string) => {
    const q: Record<string, unknown> = {
      select: () => q, eq: () => q, is: () => q, order: () => q, neq: () => q,
      single: () => respond(table), maybeSingle: () => respond(table),
      then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => respond(table).then(resolve, reject),
    };
    return q;
  };
  return { supabase: { from } };
});

import { saveClientAssignments, saveClientForm, updateClientGoogleLink } from '@/app/actions/clients';
import ClientSettingsPage from './page';
import { createRecordMenuGuard, RecordMenuGuardContext } from '@/context/RecordMenuGuard';

const saveButton = () => screen.getByRole('button', { name: '設定を保存' }) as HTMLButtonElement;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.workspace.userId = "actor";
  mocks.responses = {};
  mocks.params.id = 'client-1';
  searchParams.delete('tab');
  mocks.workspace.currentOrg.id = 'org-1';
});

describe('ClientSettingsPage', () => {
  it('links directly to the client list rather than depending on browser history', async () => {
    render(<ClientSettingsPage />);

    const link = await screen.findByRole('link', { name: '利用者一覧に戻る' });
    expect(link.getAttribute('href')).toBe('/app/clients');
  });

  it('still renders the client name when permission hints fail to load', async () => {
    render(<ClientSettingsPage />);
    await waitFor(() => {
      expect(screen.getByText(/テスト太郎/)).toBeTruthy();
    });
  });

  it.each(['clients', 'form_templates', 'staffs', 'assignments'])('blocks replacement after %s fails and retries', async table => {
    mocks.responses[table] = { data: [], count: 0, error: { message: 'private' } };
    render(<ClientSettingsPage />);
    const retry = await screen.findByText('再試行');
    expect(screen.queryByText('設定を保存')).toBeNull();
    expect(screen.queryByText(/private/)).toBeNull();
    delete mocks.responses[table];
    fireEvent.click(retry);
    await screen.findByText(/テスト太郎/);
    expect(saveButton().disabled).toBe(false);
  });

  it.each([
    ['clients', null, 0],
    ['clients', { name: '欠損' }, 1],
    ['form_templates', { schema: [{}] }, 1],
    ['staffs', [], 1],
    ['assignments', null, 0],
    ['assignments', [], 2],
  ])('rejects incomplete %s data', async (table, data, count) => {
    mocks.responses[table] = { data, count, error: null };
    render(<ClientSettingsPage />);
    await screen.findByText('再試行');
    expect(screen.queryByText('設定を保存')).toBeNull();
  });

  it.each([
    { staff_id: 'archived', helper_id: null, default_travel_cost_yen: 300 },
    { staff_id: null, helper_id: 'archived-helper', default_travel_cost_yen: 300 },
  ])('holds assignment replacement with a missing active staff while independent tabs save', async unresolved => {
    mocks.responses.staffs = { data: [{ id: 'staff', name: '職員', user_id: 'helper' }], count: 1, error: null };
    mocks.responses.assignments = { data: [
      { staff_id: 'staff', helper_id: 'helper', default_travel_cost_yen: 0 }, unresolved,
    ], count: 2, error: null };
    vi.mocked(saveClientForm).mockResolvedValueOnce({ ok: true, data: { success: true } });
    vi.mocked(updateClientGoogleLink).mockResolvedValueOnce({ ok: true, data: { success: true } });
    render(<ClientSettingsPage />);
    fireEvent.click(await screen.findByText('担当スタッフ'));
    expect(screen.getByText(/担当スタッフの変更・保存を保留/)).toBeTruthy();
    expect(screen.queryByText('担当追加')).toBeNull();
    expect(saveButton().disabled).toBe(true);
    fireEvent.click(saveButton());
    expect(saveClientAssignments).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('記録フォーム'));
    fireEvent.click(saveButton());
    await screen.findByText('フォーム設定を保存しました！');
    expect(saveClientForm).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('帳票・連携'));
    fireEvent.change(screen.getByLabelText('連携ID'), { target: { value: 'link-1' } });
    fireEvent.click(saveButton());
    await screen.findByText('テンプレートIDを保存しました');
    expect(updateClientGoogleLink).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('担当スタッフ'));
    expect(saveButton().disabled).toBe(true);
    expect(saveClientAssignments).not.toHaveBeenCalled();
  });

  it.each(['org', 'client', 'user'])('ignores late results across %s changes', async scope => {
    const pending = Promise.withResolvers<unknown>();
    const read = vi.fn(() => pending.promise);
    Object.defineProperty(mocks.responses, 'clients', { get: read, configurable: true });
    const view = render(<ClientSettingsPage />);
    await waitFor(() => expect(read).toHaveBeenCalled());
    delete mocks.responses.clients;
    if (scope === 'org') mocks.workspace.currentOrg.id = 'other-org';
    if (scope === 'client') mocks.params.id = 'other-client';
    if (scope === 'user') mocks.workspace.userId = 'other-user';
    view.rerender(<ClientSettingsPage />);
    await screen.findByText(/テスト太郎/);
    await act(async () => pending.resolve({ data: { name: '旧利用者', google_template_id: null }, error: null }));
    expect(screen.queryByText(/旧利用者/)).toBeNull();
    expect(screen.getByText(/テスト太郎/)).toBeTruthy();
  });

  it('preserves an empty schema and other edits while replacing assignments only once', async () => {
    mocks.responses.form_templates = { data: { schema: [] }, error: null };
    mocks.responses.staffs = { data: [{ id: 'staff', name: '職員', user_id: null }], count: 1, error: null };
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof saveClientAssignments>>>();
    vi.mocked(saveClientAssignments).mockReturnValueOnce(pending.promise);
    render(<ClientSettingsPage />);
    await screen.findByText('項目数0');
    expect(saveButton().disabled).toBe(true);
    fireEvent.click(screen.getByText('追加'));
    fireEvent.click(screen.getByText('担当スタッフ'));
    expect(saveButton().disabled).toBe(true);
    fireEvent.click(screen.getByText('担当追加'));
    const button = saveButton();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(saveClientAssignments).toHaveBeenCalledTimes(1);
    expect(saveClientAssignments).toHaveBeenCalledWith('org-1', 'client-1', ['staff'], {});
    await act(async () => pending.resolve({ ok: true, data: { success: true } }));
    expect(saveButton().disabled).toBe(true);
    fireEvent.click(screen.getByText('記録フォーム'));
    expect(screen.getByText('項目数1')).toBeTruthy();
    expect(saveButton().disabled).toBe(false);
  });

  it('blocks saves until a destructive confirmation settles', async () => {
    const pending = Promise.withResolvers<boolean>();
    mocks.confirm.mockReturnValueOnce(pending.promise);
    render(<ClientSettingsPage />);
    await screen.findByText('削除');
    fireEvent.click(screen.getByText('削除'));
    expect(saveButton().disabled).toBe(true);
    fireEvent.click(saveButton());
    expect(saveClientForm).not.toHaveBeenCalled();
    await act(async () => pending.resolve(false));
    expect(saveButton().disabled).toBe(false);
  });

  it('keeps the edited template link on failure and protects a successful retry', async () => {
    vi.mocked(updateClientGoogleLink)
      .mockRejectedValueOnce(new Error('private'))
      .mockResolvedValueOnce({ ok: true, data: { success: true } });
    render(<ClientSettingsPage />);
    fireEvent.click(await screen.findByText('帳票・連携'));
    expect(saveButton().disabled).toBe(true);
    const input = screen.getByLabelText('連携ID') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'link-1' } });
    fireEvent.click(saveButton());
    await screen.findByText(/時間をおいて/);
    expect(input.value).toBe('link-1');
    expect(screen.queryByText(/private/)).toBeNull();
    fireEvent.click(saveButton());
    await screen.findByText('テンプレートIDを保存しました');
    expect(saveButton().disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'link-2' } });
    expect(screen.queryByText('テンプレートIDを保存しました')).toBeNull();
  });

  it('recognizes unchanged staff resolved through a legacy helper assignment', async () => {
    mocks.responses.staffs = { data: [
      { id: 'staff', name: '職員', user_id: 'helper' },
    ], count: 1, error: null };
    mocks.responses.assignments = { data: [
      { staff_id: null, helper_id: 'helper', default_travel_cost_yen: 0 },
    ], count: 1, error: null };
    render(<ClientSettingsPage />);
    fireEvent.click(await screen.findByText('担当スタッフ'));
    fireEvent.click(screen.getByText('担当追加'));
    expect(saveButton().disabled).toBe(true);
    expect(saveClientAssignments).not.toHaveBeenCalled();
  });
  it('does not ask for discard if a new default form has merely been viewed', async () => {
    const guard = createRecordMenuGuard();
    render(<RecordMenuGuardContext.Provider value={guard}><ClientSettingsPage /></RecordMenuGuardContext.Provider>);
    await screen.findByRole('link',{name:'利用者一覧に戻る'});
    expect(guard.hasPendingRecord()).toBe(false);
    expect(guard.shouldBlock('/app/staff')).toBe(false);
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it('protects edits in another tab when leaving through the list or existing shell guard', async () => {
    const guard = createRecordMenuGuard();
    render(<RecordMenuGuardContext.Provider value={guard}><ClientSettingsPage /></RecordMenuGuardContext.Provider>);
    await screen.findByText('追加');
    fireEvent.click(screen.getByText('追加'));
    fireEvent.click(screen.getByText('帳票・連携'));
    fireEvent.change(screen.getByLabelText('連携ID'), {target:{value:'edited'}});
    fireEvent.click(screen.getByText('担当スタッフ'));
    expect(saveButton().disabled).toBe(true);
    expect(guard.hasPendingRecord()).toBe(true);
    mocks.confirm.mockResolvedValueOnce(false);
    await act(async () => fireEvent.click(screen.getByRole('link', {name:'利用者一覧に戻る'})));
    expect(mocks.router.push).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('帳票・連携'));
    expect((screen.getByLabelText('連携ID') as HTMLInputElement).value).toBe('edited');
    mocks.confirm.mockResolvedValueOnce(true);
    await act(async () => { expect(guard.shouldBlock('/app/staff')).toBe(true); });
    expect(mocks.router.push).toHaveBeenCalledExactlyOnceWith('/app/staff');
    expect(saveClientForm).not.toHaveBeenCalled();
    expect(updateClientGoogleLink).not.toHaveBeenCalled();
  });
});

it('adopts MCP assignment changes only against full current set, preserving untouched zero',async()=>{
 const org='86300000-0000-4000-8000-000000000001',client='86300000-0000-4000-8000-000000000002',a='86300000-0000-4000-8000-000000000003',b='86300000-0000-4000-8000-000000000004';
 mocks.workspace.currentOrg.id=org;mocks.params.id=client;
 mocks.responses.staffs={data:[{id:a,name:'職員A',user_id:null},{id:b,name:'職員B',user_id:null}],count:2,error:null};
 mocks.responses.assignments={data:[{staff_id:a,helper_id:null,default_travel_cost_yen:null},{staff_id:b,helper_id:null,default_travel_cost_yen:0}],count:2,error:null};
 vi.mocked(saveClientAssignments).mockImplementationOnce(async()=>{
  mocks.responses.assignments={data:[{staff_id:a,helper_id:null,default_travel_cost_yen:55},{staff_id:b,helper_id:null,default_travel_cost_yen:0}],count:2,error:null};
  return {ok:true,data:{success:true}};
 });
 render(<ClientSettingsPage />);
 fireEvent.click(await screen.findByText('担当スタッフ'));
 fireEvent.click(screen.getByRole('button',{name:'AIの担当候補を確認'}));
 fireEvent.change(screen.getByLabelText('担当候補JSON'),{target:{value:JSON.stringify({candidate:{organization_id:org,client_id:client,snapshot:{completeness:'complete_claimed',assignments:[{staff_id:a,default_travel_cost_yen:null},{staff_id:b,default_travel_cost_yen:0}]},changes:[{operation:'change_cost',staff_id:a,default_travel_cost_yen:55}]}})}});
 fireEvent.click(screen.getByRole('button',{name:'差分を確認'}));
 expect(saveClientAssignments).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'未保存の担当設定に反映'}));
 expect(saveClientAssignments).not.toHaveBeenCalled();
 fireEvent.click(saveButton());
 await screen.findByText('担当スタッフを更新しました！');
 expect(saveClientAssignments).toHaveBeenCalledExactlyOnceWith(org,client,[a,b],{[a]:55,[b]:0});
});

it('holds adopted candidate when the complete assignment set changed before normal save',async()=>{
 const org='86300000-0000-4000-8000-000000000001',client='86300000-0000-4000-8000-000000000002',a='86300000-0000-4000-8000-000000000003',b='86300000-0000-4000-8000-000000000004';
 mocks.workspace.currentOrg.id=org;mocks.params.id=client;
 mocks.responses.staffs={data:[{id:a,name:'職員A',user_id:null},{id:b,name:'職員B',user_id:null}],count:2,error:null};
 mocks.responses.assignments={data:[{staff_id:a,helper_id:null,default_travel_cost_yen:null}],count:1,error:null};
 render(<ClientSettingsPage />);
 fireEvent.click(await screen.findByText('担当スタッフ'));
 fireEvent.click(screen.getByRole('button',{name:'AIの担当候補を確認'}));
 fireEvent.change(screen.getByLabelText('担当候補JSON'),{target:{value:JSON.stringify({candidate:{organization_id:org,client_id:client,snapshot:{completeness:'complete_claimed',assignments:[{staff_id:a,default_travel_cost_yen:null}]},changes:[{operation:'change_cost',staff_id:a,default_travel_cost_yen:55}]}})}});
 fireEvent.click(screen.getByRole('button',{name:'差分を確認'}));
 fireEvent.click(screen.getByRole('button',{name:'未保存の担当設定に反映'}));
 mocks.responses.assignments={data:[{staff_id:a,helper_id:null,default_travel_cost_yen:null},{staff_id:b,helper_id:null,default_travel_cost_yen:0}],count:2,error:null};
 fireEvent.click(saveButton());
 await screen.findByText('担当設定が変わりました。画面を開き直して現在の担当を確認してください。');
 expect(saveClientAssignments).not.toHaveBeenCalled();
});

it('holds candidate result when normal save is acknowledged but returned assignment state differs',async()=>{
 const org='86300000-0000-4000-8000-000000000001',client='86300000-0000-4000-8000-000000000002',a='86300000-0000-4000-8000-000000000003';
 mocks.workspace.currentOrg.id=org;mocks.params.id=client;
 mocks.responses.staffs={data:[{id:a,name:'職員A',user_id:null}],count:1,error:null};
 mocks.responses.assignments={data:[{staff_id:a,helper_id:null,default_travel_cost_yen:null}],count:1,error:null};
 vi.mocked(saveClientAssignments).mockResolvedValueOnce({ok:true,data:{success:true}});
 render(<ClientSettingsPage />);
 fireEvent.click(await screen.findByText('担当スタッフ'));
 fireEvent.click(screen.getByRole('button',{name:'AIの担当候補を確認'}));
 fireEvent.change(screen.getByLabelText('担当候補JSON'),{target:{value:JSON.stringify({candidate:{organization_id:org,client_id:client,snapshot:{completeness:'complete_claimed',assignments:[{staff_id:a,default_travel_cost_yen:null}]},changes:[{operation:'change_cost',staff_id:a,default_travel_cost_yen:55}]}})}});
 fireEvent.click(screen.getByRole('button',{name:'差分を確認'}));
 fireEvent.click(screen.getByRole('button',{name:'未保存の担当設定に反映'}));
 fireEvent.click(saveButton());
 await screen.findByText('候補の保存結果を照合できません。再送信せず、画面を開き直して現在の担当と交通費を確認してください。');
 expect(saveButton().disabled).toBe(true);
 expect(screen.queryByText('担当スタッフを更新しました！')).toBeNull();
 fireEvent.click(saveButton());
 expect(saveClientAssignments).toHaveBeenCalledOnce();
});

it('opens the explicit assignment tab from the MCP link',async()=>{
 searchParams.set('tab','assignments');
 render(<ClientSettingsPage />);
 expect(await screen.findByRole('button',{name:'AIの担当候補を確認'})).toBeTruthy();
 expect(screen.getByRole('tab',{name:'担当スタッフ'}).getAttribute('aria-selected')).toBe('true');
});
