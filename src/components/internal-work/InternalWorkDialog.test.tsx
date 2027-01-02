// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import InternalWorkDialog from './InternalWorkDialog';
import { subscribeRecordFeed } from '@/utils/recordFeedUpdates';

const { save, confirm, toast } = vi.hoisted(() => ({ save: vi.fn(), confirm: vi.fn(), toast: vi.fn() }));
vi.mock('@/app/actions/internalWork', () => ({ saveInternalWork: save }));
vi.mock('@/components/ui/ConfirmProvider', () => ({ useConfirm: () => confirm }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: toast }) }));

afterEach(cleanup);
beforeEach(() => { vi.clearAllMocks(); save.mockResolvedValue({ ok: true, data: { success: true, id: 'work-1' } }); confirm.mockResolvedValue(false); });
function open(onClose = vi.fn(), onSaved = vi.fn()) {
  render(<ThemeProvider theme={theme}><InternalWorkDialog open organizationId="org-1" staffOptions={[{ id: 'staff-1', name: 'テスト担当' }]} onClose={onClose} onSaved={onSaved} /></ThemeProvider>);
  return { onClose, onSaved, dialog: screen.getByRole('dialog', { name: '内勤を記録' }) };
}
describe('InternalWorkDialog record UI', () => {
  it('uses the record header and labelled inputs, with the existing save payload and callback order', async () => {
    const { onClose, onSaved, dialog } = open();
    const actions = within(dialog).getByRole('group', { name: '記録操作' });
    expect(within(actions).getByRole('button', { name: '保存' })).toBeTruthy();
    expect(within(dialog).getByText('テスト担当')).toBeTruthy();
    expect(within(dialog).queryByRole('combobox', { name: /担当スタッフ/ })).toBeNull();
    expect(within(dialog).getByLabelText('開始日時', { exact: false })).toBeTruthy();
    expect(within(dialog).getByLabelText('終了日時', { exact: false })).toBeTruthy();
    fireEvent.click(within(actions).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ organizationId: 'org-1', staffId: 'staff-1', title: '会議', workType: 'meeting', workHours: 1, note: '' }));
    expect(save.mock.invocationCallOrder[0]).toBeLessThan(onSaved.mock.invocationCallOrder[0]);
    expect(onSaved.mock.invocationCallOrder[0]).toBeLessThan(onClose.mock.invocationCallOrder[0]);
  });
  it('shows the existing title and hours constraints by their inputs before saving', () => {
    const { dialog } = open();
    fireEvent.change(within(dialog).getByLabelText('件名', { exact: false }), { target: { value: '' } });
    fireEvent.change(within(dialog).getByLabelText('内勤時間', { exact: false }), { target: { value: '0' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
    expect(save).not.toHaveBeenCalled();
    expect(within(dialog).getByText('件名を1〜100文字で入力してください')).toBeTruthy();
    expect(within(dialog).getByLabelText('件名', { exact: false }).getAttribute('aria-invalid')).toBe('true');
    expect(within(dialog).getByText('内勤時間を0より大きく24以下で入力してください')).toBeTruthy();
  });
  it('keeps edited input when cancellation of an unsaved close is declined', async () => {
    const { dialog, onClose } = open();
    fireEvent.change(within(dialog).getByLabelText('メモ'), { target: { value: '未保存のメモ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'キャンセル' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledOnce());
    expect(onClose).not.toHaveBeenCalled();
    expect(within(dialog).getByDisplayValue('未保存のメモ')).toBeTruthy();
  });
  it('closes unchanged input directly and edited input after confirmation', async () => {
    const { dialog, onClose } = open();
    fireEvent.click(within(dialog).getByRole('button', { name: '閉じる' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(confirm).not.toHaveBeenCalled();
    confirm.mockResolvedValue(true);
    fireEvent.change(within(dialog).getByLabelText('メモ'), { target: { value: '編集' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '閉じる' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
  });
  it('uses the shared busy button and disables controls while the existing save is pending', async () => {
    let finish!: () => void;
    save.mockReturnValue(new Promise((resolve) => { finish = () => resolve({ ok: true, data: { success: true, id: 'work-1' } }); }));
    const { dialog } = open();
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
    expect(within(dialog).getByRole('button', { name: /保存/ }).getAttribute('aria-busy')).toBe('true');
    expect(within(dialog).getByRole('button', { name: 'キャンセル' })).toHaveProperty('disabled', true);
    expect(within(dialog).getByLabelText('件名', { exact: false })).toHaveProperty('disabled', true);
    finish();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: '保存' })).toHaveProperty('disabled', false));
  });
  it('retains every input after failure and resets it only after successful retry', async () => {
    save.mockRejectedValueOnce(new Error('offline'));
    const { dialog, onClose } = open();
    fireEvent.change(within(dialog).getByLabelText('件名', { exact: false }), { target: { value: '研修メモ' } });
    fireEvent.change(within(dialog).getByLabelText('内勤時間', { exact: false }), { target: { value: '2.5' } });
    fireEvent.change(within(dialog).getByLabelText('メモ'), { target: { value: '再試行する入力' } });
    const before = within(dialog).getByLabelText('開始日時', { exact: false }).getAttribute('value');
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringContaining('入力内容は保持'), 'error'));
    expect(within(dialog).getByRole('alert').textContent).toContain('入力内容は保持');
    expect(onClose).not.toHaveBeenCalled(); expect(within(dialog).getByDisplayValue('研修メモ')).toBeTruthy();
    expect(within(dialog).getByDisplayValue('2.5')).toBeTruthy(); expect(within(dialog).getByDisplayValue('再試行する入力')).toBeTruthy();
    expect(within(dialog).getByLabelText('開始日時', { exact: false }).getAttribute('value')).toBe(before);
    fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(save).toHaveBeenCalledTimes(2); expect(within(dialog).getByDisplayValue('会議')).toBeTruthy();
    expect(save.mock.calls[1][0].idempotencyKey).toBe(save.mock.calls[0][0].idempotencyKey);
    expect(within(dialog).getByLabelText('メモ')).toHaveProperty('value', '');
    expect(within(dialog).getByLabelText('内勤時間', { exact: false })).toHaveProperty('value', '1');
  });
  it('uses a new key after editing failed input, then after success even for identical content', async () => {
    save.mockRejectedValueOnce(new Error('offline'));
    const { dialog, onClose } = open();
    const button = within(dialog).getByRole('button', { name: '保存' });
    fireEvent.click(button);
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.any(String), 'error'));
    fireEvent.change(within(dialog).getByLabelText('メモ'), { target: { value: '別件' } });
    fireEvent.click(button);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(save.mock.calls[1][0].idempotencyKey).not.toBe(save.mock.calls[0][0].idempotencyKey);
    fireEvent.change(within(dialog).getByLabelText('メモ'), { target: { value: '別件' } });
    fireEvent.click(button);
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
    expect(save.mock.calls[2][0].idempotencyKey).not.toBe(save.mock.calls[1][0].idempotencyKey);
  });
  it('refreshes the feed without duplicates after a committed save loses its response', async () => {
    const records = new Map<string, string>();
    let feed: string[] = [];
    const refresh = vi.fn(async () => { feed = [...records.values()]; });
    const stop = subscribeRecordFeed('org-1', refresh);
    save.mockImplementation(async (input: { idempotencyKey: string }) => {
      records.set(input.idempotencyKey, 'saved-work');
      if (save.mock.calls.length === 1) throw new Error('response lost');
      return { ok: true, data: { success: true, id: records.get(input.idempotencyKey) } };
    });
    try {
      const { dialog, onClose } = open();
      const button = within(dialog).getByRole('button', { name: '保存' });
      fireEvent.click(button);
      await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.any(String), 'error'));
      expect(refresh).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      fireEvent.click(button);
      await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
      expect(save.mock.calls[1][0]).toEqual(save.mock.calls[0][0]);
      expect(records.size).toBe(1);
      expect(refresh).toHaveBeenCalledOnce();
      expect(feed).toEqual(['saved-work']);
    } finally { stop(); }
  });
  it('does not save twice while the first request is unresolved', async () => {
    let finish!: () => void; save.mockReturnValue(new Promise((resolve) => { finish = () => resolve({ ok: true, data: { success: true, id: 'work-1' } }); }));
    const { dialog, onClose } = open(); const button = within(dialog).getByRole('button', { name: '保存' });
    fireEvent.click(button); fireEvent.click(button); fireEvent.click(within(dialog).getByRole('button', { name: '閉じる' }));
    expect(save).toHaveBeenCalledOnce(); expect(onClose).not.toHaveBeenCalled();
    finish(); await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });

});

it.each(['FORBIDDEN', 'SESSION_EXPIRED'])('keeps internal-work input after a classified %s result', async code => {
  save.mockResolvedValue({ ok: false, error: { code, message: '安全な状態表示' } });
  const { dialog, onClose, onSaved } = open();
  fireEvent.change(within(dialog).getByLabelText('メモ'), { target: { value: '保持するメモ' } });
  fireEvent.click(within(dialog).getByRole('button', { name: '保存' }));
  expect((await within(dialog).findByRole('alert')).textContent).toContain('安全な状態表示');
  expect(within(dialog).getByDisplayValue('保持するメモ')).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled(); expect(onSaved).not.toHaveBeenCalled();
  const recovery = within(dialog).queryByRole('button', { name: 'ログアウトしてやり直す' });
  if (code === 'SESSION_EXPIRED') expect(recovery?.closest('form')?.getAttribute('method')).toBe('post');
  else expect(recovery).toBeNull();
});

it('searches only available staff options for a proxy record and keeps the chosen ID in the payload', async () => {
  const onClose = vi.fn();
  render(<ThemeProvider theme={theme}><InternalWorkDialog open organizationId="org-1"
    staffOptions={[{ id: 'staff-1', name: '合成担当A' }, { id: 'staff-2', name: '合成担当B' }]}
    onClose={onClose} /></ThemeProvider>);
  const select = screen.getByRole('combobox', { name: /担当スタッフ/ });
  await userEvent.click(select);
  await userEvent.clear(select);
  await userEvent.type(select, '担当B');
  await userEvent.click(await screen.findByRole('option', { name: '合成担当B' }));
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ staffId: 'staff-2' }));
});

it('does not save against the previous staff when search text was entered without selecting a candidate', async () => {
  const onClose = vi.fn();
  render(<ThemeProvider theme={theme}><InternalWorkDialog open organizationId="org-1"
    staffOptions={[{ id: 'staff-1', name: '合成担当A' }, { id: 'staff-2', name: '合成担当B' }]}
    onClose={onClose} /></ThemeProvider>);
  const select = screen.getByRole('combobox', { name: /担当スタッフ/ });
  await userEvent.click(select);
  await userEvent.clear(select);
  await userEvent.type(select, '担当B');
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByText('候補から担当スタッフを選択してください')).toBeTruthy();
  await userEvent.click(select);
  await userEvent.click(await screen.findByRole('option', { name: '合成担当B' }));
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ staffId: 'staff-2' }));
});

it('can explicitly reselect the originally selected staff after searching', async () => {
  const onClose = vi.fn();
  render(<ThemeProvider theme={theme}><InternalWorkDialog open organizationId="org-1"
    staffOptions={[{ id: 'staff-1', name: '合成担当A' }, { id: 'staff-2', name: '合成担当B' }]}
    onClose={onClose} /></ThemeProvider>);
  const select = screen.getByRole('combobox', { name: /担当スタッフ/ });
  await userEvent.click(select);
  await userEvent.clear(select);
  await userEvent.type(select, '合成担当A');
  await userEvent.click(await screen.findByRole('option', { name: '合成担当A' }));
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ staffId: 'staff-1' }));
});

it('uses the explicitly chosen ID when staff names match', async () => {
  const onClose = vi.fn();
  render(<ThemeProvider theme={theme}><InternalWorkDialog open organizationId="org-1"
    staffOptions={[{ id: 'staff-1', name: '同名職員' }, { id: 'staff-2', name: '同名職員' }]}
    onClose={onClose} /></ThemeProvider>);
  const select = screen.getByRole('combobox', { name: /担当スタッフ/ });
  await userEvent.click(select);
  await userEvent.clear(select);
  await userEvent.type(select, '同名職員');
  await userEvent.click(await screen.findByRole('option', { name: '同名職員（staff-2）' }));
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ staffId: 'staff-2' }));
});

it('retains the retry key after response loss when the same staff is reselected', async () => {
  const onClose = vi.fn();
  const records = new Set<string>();
  save.mockImplementation(async (input: { idempotencyKey: string }) => {
    records.add(input.idempotencyKey);
    if (save.mock.calls.length === 1) throw new Error('response lost');
    return { ok: true, data: { success: true, id: 'work-1' } };
  });
  render(<ThemeProvider theme={theme}><InternalWorkDialog open organizationId="org-1"
    staffOptions={[{ id: 'staff-1', name: '合成担当A' }, { id: 'staff-2', name: '合成担当B' }]}
    onClose={onClose} /></ThemeProvider>);
  const button = screen.getByRole('button', { name: '保存' });
  await userEvent.click(button);
  await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.any(String), 'error'));
  expect(onClose).not.toHaveBeenCalled();
  const select = screen.getByRole('combobox', { name: /担当スタッフ/ });
  await userEvent.click(select);
  await userEvent.clear(select);
  await userEvent.type(select, '合成担当A');
  await userEvent.click(await screen.findByRole('option', { name: '合成担当A' }));
  await userEvent.click(button);
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(save.mock.calls[1][0]).toEqual(save.mock.calls[0][0]);
  expect(records.size).toBe(1);
});

it('keeps the previously displayed and explicitly reselected staff after roster reordering', async () => {
  const original = [{ id: 'staff-1', name: '合成担当A' }, { id: 'staff-2', name: '合成担当B' }];
  const onClose = vi.fn();
  const form = (staffOptions: typeof original) => <ThemeProvider theme={theme}><InternalWorkDialog open organizationId="org-1" staffOptions={staffOptions} onClose={onClose}/></ThemeProvider>;
  const view = render(form(original));
  const select = screen.getByRole('combobox', { name: /担当スタッフ/ });
  await userEvent.click(select);
  await userEvent.clear(select);
  await userEvent.type(select, '合成担当A');
  await userEvent.click(await screen.findByRole('option', { name: '合成担当A' }));
  view.rerender(form([...original].reverse()));
  expect(screen.getByRole('combobox', { name: /担当スタッフ/ })).toHaveProperty('value', '合成担当A');
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ staffId: 'staff-1' }));
});

it('does not silently replace a selected staff who disappears from the roster', async () => {
  const original = [{ id: 'staff-1', name: '合成担当A' }, { id: 'staff-2', name: '合成担当B' }];
  const form = (staffOptions: typeof original) => <ThemeProvider theme={theme}><InternalWorkDialog open organizationId="org-1" staffOptions={staffOptions} onClose={vi.fn()}/></ThemeProvider>;
  const view = render(form(original));
  view.rerender(form([original[1]]));
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByText('候補から担当スタッフを選択してください')).toBeTruthy();
});

it('keeps the staff choice editable if the roster shrinks during unconfirmed search', async () => {
  const original = [{ id: 'staff-1', name: '合成担当A' }, { id: 'staff-2', name: '合成担当B' }];
  const onClose = vi.fn();
  const form = (staffOptions: typeof original) => <ThemeProvider theme={theme}><InternalWorkDialog open organizationId="org-1" staffOptions={staffOptions} onClose={onClose}/></ThemeProvider>;
  const view = render(form(original));
  const select = screen.getByRole('combobox', { name: /担当スタッフ/ });
  await userEvent.click(select);
  await userEvent.clear(select);
  await userEvent.type(select, '合成担当A');
  view.rerender(form([original[0]]));
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  expect(save).not.toHaveBeenCalled();
  expect(screen.getByText('候補から担当スタッフを選択してください')).toBeTruthy();
  await userEvent.click(screen.getByRole('combobox', { name: /担当スタッフ/ }));
  await userEvent.click(await screen.findByRole('option', { name: '合成担当A' }));
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ staffId: 'staff-1' }));
});

describe('internal work candidate explicit prefill',()=>{
 const organizationId='85700000-0000-4000-8000-000000000001',staffId='85700000-0000-4000-8000-000000000002';
 const candidate={kind:'care-record-internal-work-v1',organization_id:organizationId,staff_id:staffId,title:'合成研修',work_type:'training',
   start_at:'2027-01-02T09:00:00+09:00',end_at:'2027-01-02T12:00:00+09:00',work_hours:2,note:'合成備考'};
 function openCandidate(onSaved=vi.fn()){
   render(<ThemeProvider theme={theme}><InternalWorkDialog open organizationId={organizationId}
     staffOptions={[{id:staffId,name:'合成職員'}]} mcpPrefill onClose={vi.fn()} onSaved={onSaved}/></ThemeProvider>);
   return screen.getByRole('dialog',{name:'内勤を記録'});
 }
 function paste(dialog:HTMLElement,value:unknown){
   fireEvent.change(within(dialog).getByLabelText('入力候補JSON'),{target:{value:JSON.stringify(value)}});
   fireEvent.click(within(dialog).getByRole('button',{name:'候補を確認'}));
 }
 it('requires preview, apply, then genuine save using existing payload',async()=>{
   const onSaved=vi.fn();
   save.mockResolvedValue({ok:true,data:{success:true,id:'work-1',receiptScope:'own'}});
   const dialog=openCandidate(onSaved);
   expect(within(dialog).getByRole('button',{name:'保存'})).toHaveProperty('disabled',true);paste(dialog,candidate);
   expect(within(dialog).getByRole('button',{name:'この候補を入力に反映する'})).toBeTruthy();
   expect(save).not.toHaveBeenCalled();
   fireEvent.click(within(dialog).getByRole('button',{name:'この候補を入力に反映する'}));
   expect(save).not.toHaveBeenCalled();
   expect(within(dialog).getByLabelText('件名',{exact:false})).toHaveProperty('value','合成研修');
   fireEvent.click(within(dialog).getByRole('button',{name:'保存'}));
   await waitFor(()=>expect(save).toHaveBeenCalledOnce());
   expect(save).toHaveBeenCalledWith(expect.objectContaining({organizationId,staffId,title:'合成研修',workType:'training',
      startAt:'2027-01-02T00:00:00.000Z',endAt:'2027-01-02T03:00:00.000Z',workHours:2,note:'合成備考'}));
   await waitFor(()=>expect(onSaved).toHaveBeenCalledWith({organizationId,staffId,recordId:'work-1',
     requestId:save.mock.calls[0][0].idempotencyKey,scope:'own'}));
 });
 it('rejects wrong staff and dirty input without modifying fields',()=>{
   const dialog=openCandidate();
   paste(dialog,{...candidate,staff_id:organizationId});
   expect(within(dialog).queryByRole('button',{name:'この候補を入力に反映する'})).toBeNull();
   fireEvent.change(within(dialog).getByLabelText('件名',{exact:false}),{target:{value:'編集済み'}});
   paste(dialog,candidate);
   expect(within(dialog).queryByRole('button',{name:'この候補を入力に反映する'})).toBeNull();
   expect(within(dialog).getByLabelText('件名',{exact:false})).toHaveProperty('value','編集済み');
   expect(save).not.toHaveBeenCalled();
 });
});
