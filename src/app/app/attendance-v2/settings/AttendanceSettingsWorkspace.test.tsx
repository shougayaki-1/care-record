// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AttendanceSettingsPanels, AttendanceSettingsWorkspace } from './AttendanceSettingsWorkspace';
import { invalidateWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { rememberReportExportSettingsReturn } from '@/utils/reportExportSettingsReturn';

const mocks = vi.hoisted(() => ({ work: vi.fn(), payroll: vi.fn(), blockers:vi.fn(), params: new URLSearchParams(), push: vi.fn(), replace: vi.fn(), org: 'office', canPayroll: true, canGeneral: false }));
vi.mock('next/navigation', () => ({ useSearchParams: () => mocks.params, useRouter: () => ({ push: mocks.push, replace: mocks.replace }) }));
vi.mock('@/context/WorkspaceContext', async () => {
  const { FULL_PERMISSIONS, EMPTY_PERMISSIONS } = await import('@/utils/permissions');
  return { useWorkspace: () => ({ currentOrg: { id: mocks.org, effectivePermissions: mocks.canGeneral ? FULL_PERMISSIONS : EMPTY_PERMISSIONS },
    userId:'synthetic-user', status:'ready' }) };
});
vi.mock('@/app/actions/normalPayroll', () => ({ getPayrollSettingsBlockers: mocks.blockers }));
vi.mock('@/features/attendance/AttendanceNavigation', async () => {
  const { createContext } = await import('react');
  return { OfficeChanged: createContext(null), useAttendancePermission: () => ({
    owner:true, work_settings:true, attendance:true, payroll_manage:mocks.canPayroll, payroll_read:mocks.canPayroll,
  }) };
});
vi.mock('@/features/attendance/AttendanceSettingsPanel', () => ({
  AttendanceSettingsPanel: () => <div>事業所の運用設定</div>,
}));
vi.mock('./work/WorkSettingsEditor', () => ({
  WorkSettingsEditor: ({ section }: { section: string }) => {
    mocks.work(section);
    return <><div>勤務設定: {section}</div><input aria-label="勤務設定入力" /></>;
  },
}));
vi.mock('./payroll/PayrollSettingsPage', () => ({
  PayrollSettingsPage: (props: object) => {
    mocks.payroll(props);
    return <div>給与条件の編集</div>;
  },
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); mocks.params = new URLSearchParams(); mocks.org = 'office'; mocks.canPayroll = true; mocks.canGeneral = false; invalidateWorkspaceSession(); window.history.replaceState(null, '', '/'); });

it('opens no editor on the landing and preserves existing work input through its item menu', () => {
  render(<AttendanceSettingsPanels org="office" owner canWork canPayroll />);
  expect(screen.getByRole('heading', { name: '事業所全体' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '職員ごと' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'アカウントごと' })).toBeTruthy();
  expect(mocks.work).not.toHaveBeenCalled();
  expect(mocks.payroll).not.toHaveBeenCalled();
  expect(screen.queryByText('事業所の運用設定')).toBeNull();
  expect(screen.getByRole('link', { name: '所属・在籍' }).getAttribute('href')).toBe('/app/staff/attendance');
  expect(screen.getByRole('link', { name: '勤怠・給与の担当権限' }).getAttribute('href')).toBe('/app/accounts/attendance');

  fireEvent.click(screen.getByRole('button', { name: '勤務規則' }));
  expect(screen.getByText('勤務設定: rules')).toBeTruthy();
  const input = screen.getByRole('textbox', { name: '勤務設定入力' }) as HTMLInputElement;
  fireEvent.change(input, { target: { value: '合成入力' } });
  fireEvent.click(screen.getByRole('button', { name: '設定へ戻る' }));
  fireEvent.click(screen.getByRole('button', { name: '休日・休暇・上限' }));
  expect(screen.getByText('勤務設定: individual')).toBeTruthy();
  expect(screen.getByRole('textbox', { name: '勤務設定入力' })).toBe(input);
  fireEvent.click(screen.getByRole('button', { name: '設定へ戻る' }));
  fireEvent.click(screen.getByRole('button', { name: '給与条件' }));
  expect(screen.getByText('給与条件の編集')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '設定へ戻る' }));
  fireEvent.click(screen.getByRole('button', { name: '勤務規則' }));
  expect(screen.getByRole('textbox', { name: '勤務設定入力' })).toBe(input);
  expect(input.value).toBe('合成入力');
});

it('opens the exact linked payroll editor without reading unrelated settings for a specialised manager', () => {
  render(<AttendanceSettingsPanels org="office" owner={false} canWork={false} canPayroll initialPane="payroll"
    payrollTarget={{ staff: 'example-staff', month: '2027-01', contract: 'example-contract' }} />);
  expect(mocks.work).not.toHaveBeenCalled();
  expect(mocks.payroll).toHaveBeenCalledWith({
    staff: 'example-staff', month: '2027-01', contract: 'example-contract', inSettings: true,
  });
  fireEvent.click(screen.getByRole('button', { name: '設定へ戻る' }));
  expect(screen.getByRole('button', { name: '給与条件' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '勤務規則' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '事業所全体' })).toBeNull();
});

it('does not mount an unauthorised payroll pane even when the requested item is payroll', () => {
  render(<AttendanceSettingsPanels org="office" owner={false} canWork canPayroll={false} initialPane="payroll" />);
  expect(screen.queryByRole('button', { name: '給与条件' })).toBeNull();
  expect(mocks.payroll).not.toHaveBeenCalled();
  expect(mocks.work).not.toHaveBeenCalled();
  expect(screen.getByText(/指定された設定は現在の権限では編集できません/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '勤務規則' }));
  expect(screen.getByText('勤務設定: rules')).toBeTruthy();
});

it('preserves work and payroll coordinates on a rule link and explicit office tab navigation', () => {
  const staff = '60000000-0000-4000-8000-000000000001';
  mocks.params = new URLSearchParams({
    settingsPane: 'rules', ruleDate: '2026-12-31',
    fromWork:'work', staff, start:'2027-01-01',end:'2027-02-01',day:'2027-01-02',
    returnTo:'https://example.invalid',
  });
  const view = render(<AttendanceSettingsWorkspace />);
  const back = screen.getByRole('link',{name:'勤務実績に戻る'});
  const url = new URL(back.getAttribute('href')!, 'https://care-record.invalid');
  expect(url.pathname).toBe('/app/attendance-v2/work');
  expect(url.searchParams.get('staff')).toBe(staff);
  expect(url.searchParams.get('day')).toBe('2027-01-02');
  expect(url.searchParams.get('start')).toBe('2027-01-01');
  expect(url.searchParams.has('returnTo')).toBe(false);
  mocks.params = new URLSearchParams({settingsPane:'office',payrollMonth:'2027-01',payrollStaff:'all',payrollPage:'2'});
  view.rerender(<AttendanceSettingsWorkspace />);
  expect(screen.getByText('事業所の運用設定').closest('[hidden]')).toBeNull();
  expect(screen.getByRole('link',{name:'給与管理に戻る'}).getAttribute('href')).toContain('payrollPage=2');
});

it('links to authorized payroll preparation and mounts no editor instead of preloading the full register', () => {
  render(<AttendanceSettingsWorkspace />);
  expect(mocks.blockers).not.toHaveBeenCalled();
  const href = screen.getByRole('link', { name: '給与計算の準備を確認' }).getAttribute('href')!;
  expect(href).toContain('/app/attendance-v2/payroll?');
  expect(href).toContain('payrollStatus=prepare');
  expect(mocks.work).not.toHaveBeenCalled();
  expect(mocks.payroll).not.toHaveBeenCalled();
});

it('checks concrete authorized settings issues only on explicit request or explicit page change', async () => {
  const row={name:'合成職員A',period:'期間未設定',reason:'給与条件を設定してください。',href:'/app/attendance-v2/settings/payroll?staff=example'};
  mocks.blockers.mockResolvedValueOnce({ok:true,data:{enabled:true,page:0,total:13,rows:Array.from({length:12},(_,i)=>({...row,name:row.name+i}))}})
    .mockResolvedValueOnce({ok:true,data:{enabled:true,page:1,total:13,rows:[row]}});
  render(<AttendanceSettingsWorkspace />);
  expect(mocks.blockers).not.toHaveBeenCalled();
  fireEvent(window,new Event('focus'));
  expect(mocks.blockers).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'給与設定の不足を確認'}));
  expect(await screen.findByText(/13件（1〜12件）/)).toBeTruthy();
  expect(mocks.blockers).toHaveBeenCalledExactlyOnceWith('office',expect.stringMatching(/^\d{4}-\d{2}$/),0);
  expect(screen.getAllByRole('link',{name:'確認する'})).toHaveLength(12);
  fireEvent(window,new Event('focus'));
  expect(mocks.blockers).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button',{name:'次へ'}));
  expect(await screen.findByText(/13件（13〜13件）/)).toBeTruthy();
  expect(mocks.blockers).toHaveBeenLastCalledWith('office',expect.stringMatching(/^\d{4}-\d{2}$/),1);
  expect(screen.getByRole('link',{name:'確認する'}).getAttribute('href')).toContain('/app/attendance-v2/settings/payroll');
  expect(mocks.work).not.toHaveBeenCalled();
  expect(mocks.payroll).not.toHaveBeenCalled();
});

it('does not claim a successful check from a read failure', async () => {
  mocks.blockers.mockResolvedValue({ok:false,error:{code:'FORBIDDEN',message:'合成権限なし'}});
  render(<AttendanceSettingsWorkspace />);
  fireEvent.click(screen.getByRole('button',{name:'給与設定の不足を確認'}));
  await waitFor(()=>expect(screen.getByRole('status').textContent).toContain('取得できませんでした'));
  expect(screen.queryByText(/設定不足はありません/)).toBeNull();
  expect(screen.getByRole('button',{name:'給与条件'})).toBeTruthy();
});


const blockerRow = { name: '設定未登録職員', period: '期間未設定', reason: '給与条件を設定してください。',
  href: '/app/attendance-v2/settings/payroll?staff=example&month=2027-01' };

async function openSecondBlockerPage() {
  window.history.replaceState(null, '', '/app/attendance-v2/settings');
  mocks.blockers.mockResolvedValueOnce({ok:true,data:{enabled:true,page:0,total:13,
    rows:Array.from({length:12},(_,i)=>({...blockerRow,name:blockerRow.name+i}))}})
    .mockResolvedValueOnce({ok:true,data:{enabled:true,page:1,total:13,rows:[blockerRow]}});
  const view = render(<AttendanceSettingsWorkspace />);
  fireEvent.click(screen.getByRole('button',{name:'給与設定の不足を確認'}));
  expect(await screen.findByText(/13件（1〜12件）/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'次へ'}));
  expect(await screen.findByText(/13件（13〜13件）/)).toBeTruthy();
  const month = mocks.blockers.mock.calls[1][1] as string;
  fireEvent.click(screen.getByRole('link',{name:'確認する'}));
  expect(mocks.push).toHaveBeenCalledExactlyOnceWith(blockerRow.href);
  const source = { state: window.history.state, href: window.location.pathname + window.location.search };
  view.unmount();
  window.history.pushState(null,'',blockerRow.href);
  mocks.params = new URLSearchParams(window.location.search);
  return { month, source };
}

it('rechecks an explicitly visited blocker on return to settings, clamping the old page and focusing the summary when it disappeared', async () => {
  const { month } = await openSecondBlockerPage();
  mocks.blockers.mockResolvedValueOnce({ok:true,data:{enabled:true,page:0,total:12,
    rows:Array.from({length:12}, (_,i)=>({...blockerRow,name:'別職員'+i,href:'/other/'+i}))}});
  render(<AttendanceSettingsWorkspace initialPane="payroll" payrollTarget={{staff:'example',month}} />);
  expect(mocks.blockers).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button',{name:'設定へ戻る'}));
  const summary = await screen.findByText(/12件（1〜12件）/);
  expect(mocks.blockers).toHaveBeenCalledTimes(3);
  expect(mocks.blockers).toHaveBeenLastCalledWith('office',month,1);
  expect(screen.queryByText(blockerRow.name)).toBeNull();
  await waitFor(()=>expect(document.activeElement).toBe(summary));
  expect(screen.queryByRole('button',{name:'前へ'})).toBeNull();
  fireEvent(window,new Event('focus'));
  expect(mocks.blockers).toHaveBeenCalledTimes(3);
});

it('rechecks only the explicit browser return receipt and restores focus to the matching current blocker if it remains', async () => {
  const { month, source } = await openSecondBlockerPage();
  mocks.blockers.mockResolvedValueOnce({ok:true,data:{enabled:true,page:1,total:13,rows:[blockerRow]}});
  window.history.replaceState(source.state, '', source.href);
  mocks.params = new URLSearchParams(window.location.search);
  render(<AttendanceSettingsWorkspace />);
  const link = await screen.findByRole('link',{name:'確認する'});
  expect(mocks.blockers).toHaveBeenCalledTimes(3);
  expect(mocks.blockers).toHaveBeenLastCalledWith('office', month, 1);
  await waitFor(()=>expect(document.activeElement).toBe(link));
});

it('does not carry a prior blocker check across a workspace boundary or a fresh settings entry', async () => {
  const { month, source } = await openSecondBlockerPage();
  window.history.replaceState(null, '', source.href);
  mocks.params = new URLSearchParams(window.location.search);
  const fresh = render(<AttendanceSettingsWorkspace />);
  await new Promise(resolve => setTimeout(resolve,10));
  expect(mocks.blockers).toHaveBeenCalledTimes(2);
  fresh.unmount();
  invalidateWorkspaceSession();
  mocks.org = 'other-office';
  window.history.replaceState(source.state, '', source.href);
  const other = render(<AttendanceSettingsWorkspace />);
  await new Promise(resolve => setTimeout(resolve,10));
  expect(mocks.blockers).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(blockerRow.name)).toBeNull();
  other.unmount();
  mocks.org = 'office'; mocks.canPayroll = false;
  render(<AttendanceSettingsWorkspace initialPane="payroll" payrollTarget={{staff:'example',month}}/>);
  expect(screen.queryByRole('button',{name:'給与設定の不足を確認'})).toBeNull();
  expect(mocks.blockers).toHaveBeenCalledTimes(2);
});


it.each([
  ['shiftTab=patterns&month=2027-02&returnTo=https://example.test&staffId=private', 'シフト管理に戻る', '/app/shifts/manage?shiftTab=patterns&month=2027-02'],
  ['from=report-export&clientId=private&returnTo=https://example.test', '帳票・出力に戻る', '/app/reports?view=export'],
])('preserves the validated original ordinary settings return (%s)', (query, label, href) => {
  mocks.canGeneral = true;
  mocks.params = new URLSearchParams(query);
  render(<AttendanceSettingsWorkspace initialPane="rules" />);
  expect(screen.getByRole('link', {name: label}).getAttribute('href')).toBe(href);
  expect(mocks.work).toHaveBeenCalledWith('rules');
  expect(mocks.payroll).not.toHaveBeenCalled();
});

it.each(['shiftTab=patterns&month=2027-02', 'from=report-export'])('omits ordinary origins without current permission (%s)', query => {
  mocks.canGeneral = false;
  mocks.params = new URLSearchParams(query);
  render(<AttendanceSettingsWorkspace />);
  expect(screen.queryByRole('link', { name: /シフト管理に戻る|帳票・出力に戻る/ })).toBeNull();
});

it.each(['shiftTab=patterns&from=report-export', 'from=report-export&from=report-export', 'shiftTab=patterns&fromWork=invalid',
  'from=https://example.test', 'from=report-export&payrollMonth=invalid'])('does not treat competing or arbitrary origins as navigation (%s)', query => {
  mocks.canGeneral = true;
  mocks.params = new URLSearchParams(query);
  render(<AttendanceSettingsWorkspace />);
  expect(screen.queryByRole('link', { name: /シフト管理に戻る|帳票・出力に戻る/ })).toBeNull();
});


it('consumes an ordinary export receipt after entering the specialist settings instead of widening the return search', () => {
  const shiftId = '60000000-0000-4000-8000-000000000001';
  const token = rememberReportExportSettingsReturn({ userId: 'synthetic-user', organizationId: 'office' }, {
    organizationId: 'office', filterClientId: 'all', filterStatus: 'approved', filterShiftId: shiftId,
    startDate: '2027-01-02', endDate: '2027-01-08', onlyPending: false, order: 'desc', orderBy: 'start_at',
  }, false);
  expect(token).toBeTruthy();
  mocks.canGeneral = true;
  mocks.params = new URLSearchParams('from=report-export&exportReturn=' + token);
  render(<AttendanceSettingsWorkspace initialPane="rules" />);
  expect(screen.queryByRole('link', { name: '帳票・出力に戻る' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '帳票・出力に戻る' }));
  const returned = new URL(mocks.replace.mock.calls[0][0], 'https://example.invalid');
  expect(returned.pathname).toBe('/app/reports');
  expect(returned.searchParams.get('shiftId')).toBe(shiftId);
  expect(returned.searchParams.get('from')).toBe('2027-01-02');
  expect(returned.searchParams.get('view')).toBe('export');
  expect(returned.searchParams.has('exportReturn')).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '帳票・出力に戻る' }));
  expect(mocks.replace).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/元の帳票の検索条件を復元できません/)).toBeTruthy();
});

it.each(['exportReturn=invalid', 'exportReturn=invalid&exportReturn=another'])('does not broaden an invalid specialist return (%s)', tokenQuery => {
  mocks.canGeneral = true;
  mocks.params = new URLSearchParams('from=report-export&' + tokenQuery);
  render(<AttendanceSettingsWorkspace />);
  fireEvent.click(screen.getByRole('button', { name: '帳票・出力に戻る' }));
  expect(mocks.replace).not.toHaveBeenCalled();
  expect(screen.getByText(/元の帳票の検索条件を復元できません/)).toBeTruthy();
});
