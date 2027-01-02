// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn() }));
vi.mock('@/app/actions/mcpBusinessAlerts', () => ({ getBusinessAlertPreferences: mocks.get, setBusinessAlertPreferences: mocks.set }));
import { BusinessAlertSettings } from './BusinessAlertSettings';
const initial = { enabled: false, frequency: 'daily', pending_reports: false, unassigned_shifts: false };
beforeEach(() => { vi.resetAllMocks(); mocks.get.mockResolvedValue({ ok: true, data: initial }); });
afterEach(cleanup);
it('lets the recipient select and save only their own alert preferences', async () => {
  mocks.set.mockResolvedValue({ ok: true, data: { ...initial, enabled: true, pending_reports: true } });
  await act(async () => { render(<BusinessAlertSettings organizationId="org" organizationName="事業所 A" />); });
  expect(await screen.findByText(/事業所: 事業所 A/)).toBeTruthy();
  fireEvent.click(screen.getByRole('switch', { name: '業務通知を受け取る' }));
  fireEvent.click(screen.getByRole('checkbox', { name: '未承認の記録' }));
  fireEvent.click(screen.getByRole('button', { name: '通知設定を保存' }));
  expect(await screen.findByText('通知設定を保存しました。')).toBeTruthy();
  expect(mocks.set).toHaveBeenCalledWith('org', { ...initial, enabled: true, pending_reports: true });
});
it('allows alerts to be stopped', async () => {
  mocks.get.mockResolvedValue({ ok: true, data: { ...initial, enabled: true, pending_reports: true } });
  mocks.set.mockResolvedValue({ ok: true, data: { ...initial, pending_reports: true } });
  await act(async () => { render(<BusinessAlertSettings organizationId="org" organizationName="事業所 A" />); });
  fireEvent.click(await screen.findByRole('switch', { name: '業務通知を受け取る' }));
  fireEvent.click(screen.getByRole('button', { name: '通知設定を保存' }));
  expect(await screen.findByText('通知設定を保存しました。')).toBeTruthy();
  expect(mocks.set).toHaveBeenCalledWith('org', { ...initial, pending_reports: true });
});

it('does not allow a pending save to overwrite unsaved edits or acknowledge later changes', async () => {
  let complete!: (result: { ok: true; data: typeof initial }) => void;
  mocks.set.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  render(<BusinessAlertSettings organizationId="org" organizationName="事業所 A" />);
  const toggle = await screen.findByRole('switch', { name: '業務通知を受け取る' });
  const weekly = screen.getByRole('radio', { name: '毎週' });
  const pending = screen.getByRole('checkbox', { name: '未承認の記録' });
  fireEvent.click(toggle);
  fireEvent.click(pending);
  const save = screen.getByRole('button', { name: '通知設定を保存' });
  fireEvent.click(save);
  expect(toggle.matches(':disabled')).toBe(true);
  expect(weekly.matches(':disabled')).toBe(true);
  expect(pending.matches(':disabled')).toBe(true);
  expect(save.matches(':disabled')).toBe(true);
  fireEvent.click(weekly);
  fireEvent.click(save);
  expect((weekly as HTMLInputElement).checked).toBe(false);
  expect(mocks.set).toHaveBeenCalledTimes(1);
  await act(async () => { complete({ ok: true, data: { ...initial, enabled: true, pending_reports: true } }); });
  expect(screen.getByText('通知設定を保存しました。')).toBeTruthy();
  fireEvent.click(weekly);
  expect((weekly as HTMLInputElement).checked).toBe(true);
  expect(screen.queryByText('通知設定を保存しました。')).toBeNull();
});

it('explains that enabled alerts require a category and treats reverting as unchanged', async () => {
  render(<BusinessAlertSettings organizationId="org" organizationName="事業所 A" />);
  const toggle = await screen.findByRole('switch', { name: '業務通知を受け取る' });
  fireEvent.click(toggle);
  const save = screen.getByRole('button', { name: '通知設定を保存' });
  expect(save.matches(':disabled')).toBe(true);
  expect(screen.getByText('通知する内容を1つ以上選んでください。')).toBeTruthy();
  fireEvent.click(save);
  expect(mocks.set).not.toHaveBeenCalled();
  fireEvent.click(toggle);
  expect(save.matches(':disabled')).toBe(true);
  expect(screen.queryByText('通知する内容を1つ以上選んでください。')).toBeNull();
  fireEvent.click(save);
  expect(mocks.set).not.toHaveBeenCalled();
});

it('does not enable saving until preferences differ from the values just loaded', async () => {
  render(<BusinessAlertSettings organizationId="org" organizationName="事業所 A" />);
  const save = await screen.findByRole('button', { name: '通知設定を保存' });
  expect(save.matches(':disabled')).toBe(true);
  expect(screen.getByText('変更はありません。')).toBeTruthy();
  fireEvent.click(save);
  expect(mocks.set).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('radio', { name: '毎週' }));
  expect(save.matches(':disabled')).toBe(false);
  expect(screen.queryByText('変更はありません。')).toBeNull();
  fireEvent.click(screen.getByRole('radio', { name: '毎日' }));
  expect(save.matches(':disabled')).toBe(true);
  fireEvent.click(save);
  expect(mocks.set).not.toHaveBeenCalled();
});

it('does not send duplicate writes after a successful save and accepts a new edit', async () => {
  const saved = { ...initial, frequency: 'weekly' };
  mocks.set.mockResolvedValueOnce({ ok: true, data: saved })
    .mockResolvedValueOnce({ ok: true, data: initial });
  render(<BusinessAlertSettings organizationId="org" organizationName="事業所 A" />);
  fireEvent.click(await screen.findByRole('radio', { name: '毎週' }));
  const save = screen.getByRole('button', { name: '通知設定を保存' });
  fireEvent.click(save);
  expect(await screen.findByText('通知設定を保存しました。')).toBeTruthy();
  expect(save.matches(':disabled')).toBe(true);
  fireEvent.click(save);
  expect(mocks.set.mock.calls).toEqual([['org', saved]]);

  fireEvent.click(screen.getByRole('radio', { name: '毎日' }));
  expect(save.matches(':disabled')).toBe(false);
  fireEvent.click(save);
  expect(await screen.findByText('通知設定を保存しました。')).toBeTruthy();
  expect(mocks.set.mock.calls).toEqual([['org', saved], ['org', initial]]);
});

it('retries a failed read without refreshing the page or writing preferences', async () => {
  mocks.get.mockResolvedValueOnce({ ok: false, error: { code: 'UNEXPECTED_ERROR', message: '一時的に読み込めませんでした。' } });
  render(<BusinessAlertSettings organizationId="org" organizationName="事業所 A" />);

  expect(await screen.findByText('一時的に読み込めませんでした。')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '通知設定を保存' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '通知設定を再取得' }));
  const toggle = await screen.findByRole('switch', { name: '業務通知を受け取る' });
  expect((toggle as HTMLInputElement).checked).toBe(false);
  expect(screen.queryByText('一時的に読み込めませんでした。')).toBeNull();
  expect(mocks.get.mock.calls).toEqual([['org'], ['org']]);
  expect(mocks.set).not.toHaveBeenCalled();
});

it('uses the existing sign-in recovery action instead of retrying an expired session', async () => {
  mocks.get.mockResolvedValueOnce({ ok: false, error: { code: 'SESSION_EXPIRED', message: 'ログインし直してください。' } });
  render(<BusinessAlertSettings organizationId="org" organizationName="事業所 A" />);

  expect(await screen.findByText('ログインし直してください。')).toBeTruthy();
  const recovery = screen.getByRole('button', { name: 'ログアウトしてやり直す' });
  expect(recovery.closest('form')?.getAttribute('action')).toBe('/api/auth/recover');
  expect(screen.queryByRole('button', { name: '通知設定を再取得' })).toBeNull();
  expect(screen.queryByRole('button', { name: '通知設定を保存' })).toBeNull();
  expect(mocks.get).toHaveBeenCalledTimes(1);
  expect(mocks.set).not.toHaveBeenCalled();
});

it('ignores a late retry response after changing organizations', async () => {
  let resolveRetry!: (result: { ok: true; data: typeof initial }) => void;
  mocks.get.mockResolvedValueOnce({ ok: false, error: { code: 'UNEXPECTED_ERROR', message: '一時的に読み込めませんでした。' } })
    .mockImplementationOnce(() => new Promise(resolve => { resolveRetry = resolve; }));
  const view = render(<BusinessAlertSettings organizationId="org-a" organizationName="事業所 A" />);
  fireEvent.click(await screen.findByRole('button', { name: '通知設定を再取得' }));
  expect(screen.getByRole('progressbar', { name: '通知設定を読み込み中' })).toBeTruthy();

  view.rerender(<BusinessAlertSettings organizationId="org-b" organizationName="事業所 B" />);
  const toggle = await screen.findByRole('switch', { name: '業務通知を受け取る' });
  await act(async () => { resolveRetry({ ok: true, data: { ...initial, enabled: true, pending_reports: true } }); });
  expect((toggle as HTMLInputElement).checked).toBe(false);
  expect(mocks.get.mock.calls).toEqual([['org-a'], ['org-a'], ['org-b']]);
  expect(mocks.set).not.toHaveBeenCalled();
});

it.each(['SESSION_EXPIRED', 'UNAUTHENTICATED'])('offers explicit recovery after a failed save (%s)', async code => {
  mocks.set.mockResolvedValueOnce({ ok: false, error: { code, message: 'ログインし直してください。' } });
  render(<BusinessAlertSettings organizationId="org" organizationName="事業所 A" />);

  const weekly = await screen.findByRole('radio', { name: '毎週' });
  fireEvent.click(weekly);
  fireEvent.click(screen.getByRole('button', { name: '通知設定を保存' }));

  expect(await screen.findByText('ログインし直してください。')).toBeTruthy();
  const recovery = screen.getByRole('button', { name: 'ログアウトしてやり直す' });
  expect(recovery.closest('form')?.getAttribute('action')).toBe('/api/auth/recover');
  expect(recovery.closest('form')?.getAttribute('method')).toBe('post');
  expect(screen.getByText('再ログインすると、保存前の変更は引き継がれません。')).toBeTruthy();
  expect((weekly as HTMLInputElement).checked).toBe(true);
  expect(screen.queryByText('通知設定を保存しました。')).toBeNull();
  expect(screen.queryByRole('button', { name: '通知設定を再取得' })).toBeNull();
  expect(mocks.get.mock.calls).toEqual([['org']]);
  expect(mocks.set.mock.calls).toEqual([['org', { ...initial, frequency: 'weekly' }]]);
});

it('keeps the usual edit and save flow after a non-session save error', async () => {
  const changed = { ...initial, frequency: 'weekly' };
  mocks.set.mockResolvedValueOnce({ ok: false, error: { code: 'FORBIDDEN', message: '選択した通知を受け取る権限がありません' } })
    .mockResolvedValueOnce({ ok: true, data: changed });
  render(<BusinessAlertSettings organizationId="org" organizationName="事業所 A" />);
  const weekly = await screen.findByRole('radio', { name: '毎週' });
  fireEvent.click(weekly);
  const submit = screen.getByRole('button', { name: '通知設定を保存' });
  fireEvent.click(submit);
  expect(await screen.findByText('選択した通知を受け取る権限がありません')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'ログアウトしてやり直す' })).toBeNull();
  expect((weekly as HTMLInputElement).checked).toBe(true);
  fireEvent.click(submit);
  expect(await screen.findByText('通知設定を保存しました。')).toBeTruthy();
  expect(mocks.set.mock.calls).toEqual([['org', changed], ['org', changed]]);
});

it('distinguishes an unsaved stop from the last confirmed receipt preference until save succeeds', async () => {
  const enabled = { ...initial, enabled: true, pending_reports: true };
  const disabled = { ...enabled, enabled: false };
  let finishSave!: (result: { ok: true; data: typeof initial }) => void;
  mocks.get.mockResolvedValueOnce({ ok: true, data: enabled });
  mocks.set.mockImplementationOnce(() => new Promise(resolve => { finishSave = resolve; }));
  render(<BusinessAlertSettings organizationId="org" organizationName="事業所 A" />);

  const receipt = await screen.findByRole('switch', { name: '業務通知を受け取る' });
  const status = screen.getByRole('status');
  expect(receipt.getAttribute('aria-describedby')).toBe(status.id);
  expect(status.textContent).toBe('最後に確認した受け取り設定：受け取る');
  fireEvent.click(receipt);
  expect((receipt as HTMLInputElement).checked).toBe(false);
  expect(status.textContent).toContain('最後に確認した受け取り設定：受け取る');
  expect(status.textContent).toContain('停止するには「通知設定を保存」を押してください。');
  expect(mocks.set).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('button', { name: '通知設定を保存' }));
  expect(status.textContent).toContain('受け取り設定の変更を保存中です。');
  expect(status.textContent).toContain('最後に確認した受け取り設定：受け取る');
  await act(async () => { finishSave({ ok: true, data: disabled }); });
  expect(status.textContent).toBe('最後に確認した受け取り設定：受け取らない');
  expect(mocks.set.mock.calls).toEqual([['org', disabled]]);
});

it('explains how to enable receipt and removes the instruction after the toggle is reverted', async () => {
  render(<BusinessAlertSettings organizationId="org" organizationName="事業所 A" />);
  const receipt = await screen.findByRole('switch', { name: '業務通知を受け取る' });
  const status = screen.getByRole('status');
  expect(status.textContent).toBe('最後に確認した受け取り設定：受け取らない');
  fireEvent.click(receipt);
  expect(status.textContent).toContain('受け取るには、通知する内容を選んでから「通知設定を保存」を押してください。');
  fireEvent.click(screen.getByRole('checkbox', { name: '未承認の記録' }));
  expect(status.textContent).toContain('受け取るには「通知設定を保存」を押してください。');
  fireEvent.click(receipt);
  expect(status.textContent).toBe('最後に確認した受け取り設定：受け取らない');
  expect(mocks.set).not.toHaveBeenCalled();
});

it('keeps the last confirmed receipt preference after a failed stop and resets it on organization change', async () => {
  const enabled = { ...initial, enabled: true, pending_reports: true };
  mocks.get.mockResolvedValueOnce({ ok: true, data: enabled });
  mocks.set.mockResolvedValueOnce({ ok: false, error: { code: 'UNEXPECTED_ERROR', message: '保存できませんでした。' } });
  const view = render(<BusinessAlertSettings organizationId="org-a" organizationName="事業所 A" />);
  fireEvent.click(await screen.findByRole('switch', { name: '業務通知を受け取る' }));
  fireEvent.click(screen.getByRole('button', { name: '通知設定を保存' }));
  expect(await screen.findByText('保存できませんでした。')).toBeTruthy();
  expect(screen.getByRole('status').textContent).toContain('最後に確認した受け取り設定：受け取る');
  expect(screen.getByRole('status').textContent).toContain('停止するには「通知設定を保存」を押してください。');

  view.rerender(<BusinessAlertSettings organizationId="org-b" organizationName="事業所 B" />);
  await screen.findByRole('switch', { name: '業務通知を受け取る' });
  expect(screen.getByRole('status').textContent).toBe('最後に確認した受け取り設定：受け取らない');
  expect(mocks.get.mock.calls).toEqual([['org-a'], ['org-b']]);
  expect(mocks.set).toHaveBeenCalledTimes(1);
});

it('distinguishes an edited frequency from a saved one without changing receipt', async () => {
  const saved = { ...initial, enabled: true, pending_reports: true };
  const weekly = { ...saved, frequency: 'weekly' };
  let complete!: (result: { ok: true; data: typeof initial }) => void;
  mocks.get.mockResolvedValueOnce({ ok: true, data: saved });
  mocks.set.mockImplementationOnce(() => new Promise(resolve => { complete = resolve; }));
  render(<BusinessAlertSettings organizationId="org" organizationName="事業所 A" />);

  fireEvent.click(await screen.findByRole('radio', { name: '毎週' }));
  const unsaved = '通知頻度・内容の変更は未保存です。';
  expect(screen.getByText(unsaved)).toBeTruthy();
  expect(screen.getByRole('status').textContent).toBe('最後に確認した受け取り設定：受け取る');
  expect(mocks.set).not.toHaveBeenCalled();

  const save = screen.getByRole('button', { name: '通知設定を保存' });
  fireEvent.click(save);
  expect(screen.getByText('通知頻度・内容の変更を保存中です。')).toBeTruthy();
  expect(screen.queryByText(unsaved)).toBeNull();
  expect(mocks.set).toHaveBeenCalledExactlyOnceWith('org', weekly);

  await act(async () => complete({ ok: true, data: weekly }));
  expect(await screen.findByText('通知設定を保存しました。')).toBeTruthy();
  expect(screen.queryByText(/通知頻度・内容の変更/)).toBeNull();
  expect(save).toHaveProperty('disabled', true);
});

it('keeps a category change visibly unsaved on failure and clears the notice on restore', async () => {
  const saved = { ...initial, enabled: true, pending_reports: true };
  mocks.get.mockResolvedValueOnce({ ok: true, data: saved });
  mocks.set.mockResolvedValueOnce({ ok: false, error: { code: 'UNEXPECTED_ERROR', message: '保存できませんでした。' } });
  render(<BusinessAlertSettings organizationId="org" organizationName="事業所 A" />);

  const category = await screen.findByRole('checkbox', { name: '未割当のシフト' });
  fireEvent.click(category);
  expect(screen.getByText('通知頻度・内容の変更は未保存です。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '通知設定を保存' }));
  expect(await screen.findByText('保存できませんでした。')).toBeTruthy();
  expect(screen.getByText('通知頻度・内容の変更は未保存です。')).toBeTruthy();
  expect(category).toHaveProperty('checked', true);

  fireEvent.click(category);
  expect(screen.queryByText(/通知頻度・内容の変更/)).toBeNull();
  expect(screen.getByText('変更はありません。')).toBeTruthy();
  expect(mocks.set).toHaveBeenCalledExactlyOnceWith('org', { ...saved, unassigned_shifts: true });
});

it('shows the receipt and detail statuses independently throughout a combined edit and save', async () => {
  const saved = { ...initial, enabled: true, pending_reports: true };
  const updated = { ...saved, enabled: false, frequency: 'weekly', unassigned_shifts: true };
  let finish!: (result: { ok: true; data: typeof initial }) => void;
  mocks.get.mockResolvedValueOnce({ ok: true, data: saved });
  mocks.set.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  render(<BusinessAlertSettings organizationId="synthetic-org" organizationName="事業所 A" />);
  const receipt = await screen.findByRole('switch', { name: '業務通知を受け取る' });
  const weekly = screen.getByRole('radio', { name: '毎週' });
  const category = screen.getByRole('checkbox', { name: '未割当のシフト' });
  const status = screen.getByRole('status');
  const detail = '通知頻度・内容の変更は未保存です。';
  const stop = '停止するには「通知設定を保存」を押してください。';

  fireEvent.click(weekly);
  expect(screen.getByText(detail)).toBeTruthy();
  fireEvent.click(receipt);
  expect(status.textContent).toContain(stop);
  expect(screen.getByText(detail)).toBeTruthy();

  fireEvent.click(screen.getByRole('radio', { name: '毎日' }));
  expect(status.textContent).toContain(stop);
  expect(screen.queryByText(detail)).toBeNull();
  fireEvent.click(weekly);
  fireEvent.click(category);
  fireEvent.click(receipt);
  expect(status.textContent).not.toContain(stop);
  expect(screen.getByText(detail)).toBeTruthy();
  fireEvent.click(receipt);

  const save = screen.getByRole('button', { name: '通知設定を保存' });
  fireEvent.click(save);
  expect(status.textContent).toContain('最後に確認した受け取り設定：受け取る');
  expect(status.textContent).toContain('受け取り設定の変更を保存中です。');
  expect(screen.getByText('通知頻度・内容の変更を保存中です。')).toBeTruthy();
  expect(mocks.set).toHaveBeenCalledExactlyOnceWith('synthetic-org', updated);
  await act(async () => finish({ ok: true, data: updated }));
  expect(status.textContent).toBe('最後に確認した受け取り設定：受け取らない');
  expect(screen.queryByText(/通知頻度・内容の変更/)).toBeNull();
  expect(save).toHaveProperty('disabled', true);
});

it('adopts a matching MCP draft only on click and uses normal explicit save with expected current state',async()=>{
 const org='31500000-0000-4000-8000-000000000001';
 const desired={...initial,enabled:true,pending_reports:true,frequency:'weekly'};
 mocks.set.mockResolvedValue({ok:true,data:desired});
 render(<BusinessAlertSettings organizationId={org} organizationName="合成事業所" />);
 fireEvent.click(await screen.findByRole('button',{name:'AIの通知設定候補を確認'}));
 fireEvent.change(screen.getByLabelText('通知設定候補JSON'),{target:{value:JSON.stringify({candidate:{organization_id:org,current:initial,desired}})}});
 fireEvent.click(screen.getByRole('button',{name:'差分を確認'}));
 expect(mocks.set).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'未保存の通知設定に反映'}));
 expect(mocks.set).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'通知設定を保存'}));
 await screen.findByText('通知設定を保存しました。');
 expect(mocks.get).toHaveBeenCalledTimes(1);
 expect(mocks.set).toHaveBeenCalledExactlyOnceWith(org,desired,initial);
});
it('holds a stale notification candidate at save rather than overriding current settings',async()=>{
 const org='31500000-0000-4000-8000-000000000001';
 const desired={...initial,enabled:true,pending_reports:true};
 mocks.get.mockResolvedValueOnce({ok:true,data:initial}).mockResolvedValueOnce({ok:true,data:{...initial,frequency:'weekly'}});
 mocks.set.mockResolvedValue({ok:false,error:{code:'VALIDATION_ERROR',message:'通知設定が変更されました。現在の設定を確認してください。'}});
 render(<BusinessAlertSettings organizationId={org} organizationName="合成事業所" />);
 fireEvent.click(await screen.findByRole('button',{name:'AIの通知設定候補を確認'}));
 fireEvent.change(screen.getByLabelText('通知設定候補JSON'),{target:{value:JSON.stringify({candidate:{organization_id:org,current:initial,desired}})}});
 fireEvent.click(screen.getByRole('button',{name:'差分を確認'}));
 fireEvent.click(screen.getByRole('button',{name:'未保存の通知設定に反映'}));
 fireEvent.click(screen.getByRole('button',{name:'通知設定を保存'}));
 await screen.findByText('通知設定が変更されました。現在の設定を確認してください。');
 expect(mocks.set).toHaveBeenCalledExactlyOnceWith(org,desired,initial);
 expect((screen.getByRole('button',{name:'通知設定を保存'}) as HTMLButtonElement).disabled).toBe(true);
 fireEvent.click(screen.getByRole('button',{name:'現在の通知設定を再取得'}));
 await screen.findByRole('switch',{name:'業務通知を受け取る'});
 expect((screen.getByRole('radio',{name:'毎週'}) as HTMLInputElement).checked).toBe(true);
});
