// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import { ActionResultError } from '@/utils/actionResult';
import { ShiftPatternModal } from './ShiftPatternModal';
const { toast } = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock('@/components/ui/ToastProvider', () => ({ useToast: () => ({ showToast: toast }) }));
vi.mock('@/app/actions/serviceTypes', () => ({ getServiceTypes: async () => ({ ok: true, data: [] }) }));
vi.mock('@/app/actions/staffRoles', () => ({ getStaffRoles: async () => ({ ok: true, data: [] }) }));
vi.mock('@/components/auth/RecoveryLogoutButton', () => ({ RecoveryLogoutButton: () => <button>ログアウトしてやり直す</button> }));
afterEach(cleanup);
beforeEach(() => vi.clearAllMocks());
it.each(['FORBIDDEN', 'SESSION_EXPIRED'])('keeps edited pattern input on %s and closes only after retry succeeds', async code => {
  const onClose = vi.fn();
  const onSave = vi.fn().mockRejectedValueOnce(new ActionResultError(code, '安全な保存拒否')).mockResolvedValue(undefined);
  render(<ThemeProvider theme={theme}><ShiftPatternModal open onClose={onClose} onSave={onSave} organizationId="org"
    clients={[{ id: 'client', name: '利用者' }]} staffs={[{ id: 'staff', name: '担当' }]}
    initialData={{ id: 'pattern', client_id: 'client', title: 'ひな形', start_time: '10:00', end_time: '12:00', rrule: 'FREQ=WEEKLY;BYDAY=MO', shift_pattern_staffs: [], shift_pattern_segments: [{ id: 'segment', service_type_id: null, start_time: '10:00', end_time: '12:00', sort_order: 0, shift_pattern_segment_staffs: [{ staff_id: 'staff', staff_role_id: null }] }] }} /></ThemeProvider>);
  await waitFor(() => expect(screen.getAllByDisplayValue('10:00')).toHaveLength(2));
  fireEvent.change(screen.getByLabelText('開始時間', { exact: false }), { target: { value: '09:30' } });
  fireEvent.click(screen.getByRole('button', { name: '設定を保存' }));
  expect(await screen.findByText('安全な保存拒否')).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByDisplayValue('09:30')).toBeTruthy();
  expect(!!screen.queryByRole('button', { name: 'ログアウトしてやり直す' })).toBe(code === 'SESSION_EXPIRED');
  fireEvent.click(screen.getByRole('button', { name: '設定を保存' }));
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(onSave).toHaveBeenNthCalledWith(2, expect.objectContaining({ startTime: '09:30:00' }), 'pattern');
});

it('imports the reviewed MCP candidate into the existing editor, never autosaves or adds base staff',async()=>{
 const org='00000000-0000-4000-8000-000000000001',client='00000000-0000-4000-8000-000000000002',staff='00000000-0000-4000-8000-000000000003';
 const onClose=vi.fn(),onSave=vi.fn().mockResolvedValue(undefined),onReviewDays=vi.fn();
 render(<ThemeProvider theme={theme}><ShiftPatternModal open onClose={onClose} onSave={onSave} organizationId={org} targetMonth="2027-01" onReviewDays={onReviewDays}
   clients={[{id:client,name:'合成利用者'}]} staffs={[{id:staff,name:'合成担当'}]} /></ThemeProvider>);
 await waitFor(()=>expect(screen.getByDisplayValue('10:00')).toBeTruthy());
 fireEvent.click(screen.getByText('MCPのひな形候補を取り込む'));
 fireEvent.change(screen.getByLabelText('ひな形候補のJSON'),{target:{value:JSON.stringify({month:'2027-01',draft:{schema_version:1,organization_id:org,client_id:client,start_time:'22:00',end_time:'06:00',weekdays:['SU'],auto_assign:false,segments:[{start_time:'23:00',end_time:'02:00',service_type_id:null,staffs:[{staff_id:staff,staff_role_id:null}]}]},exceptions:[],unverified_days:['2027-01-03']})}});
 fireEvent.click(screen.getByRole('button',{name:'候補を確認'}));
 expect(await screen.findByText(/2027-01 の暦日出現：5件/)).toBeTruthy();
 expect(screen.getByText(/再読込や別日の再開時は元の候補を取り込み直し/)).toBeTruthy();
 expect(onReviewDays).not.toHaveBeenCalled();
 expect(onSave).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'フォームに反映'}));
 expect(screen.getByRole('status').textContent).toContain('フォームに反映しました');
 expect(onSave).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'ひな形を登録'}));
 await waitFor(()=>expect(onClose).toHaveBeenCalledOnce());
 expect(onReviewDays).toHaveBeenCalledWith({month:'2027-01',clientId:client,exceptions:[],unverifiedDays:['2027-01-03']});
 expect(onSave).toHaveBeenCalledWith(expect.objectContaining({organizationId:org,clientId:client,startTime:'22:00:00',endTime:'06:00:00',rrule:'FREQ=WEEKLY;INTERVAL=1;BYDAY=SU',autoAssign:false,segments:[{start_time:'23:00:00',end_time:'02:00:00',service_type_id:null,sort_order:0,staffs:[{staff_id:staff,staff_role_id:null}]}]}),undefined);
});
