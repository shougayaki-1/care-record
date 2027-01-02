// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import { AttendanceSettingsWorkspace } from '../AttendanceSettingsWorkspace';

const mocks=vi.hoisted(()=>({read:vi.fn(),save:vi.fn(),find:vi.fn(),params:new URLSearchParams(),router:{push:vi.fn(),replace:vi.fn()}}));
vi.mock('@/app/actions/normalPayroll',()=>({getPayrollSettingsBlockers:vi.fn()}));
vi.mock('@/app/actions/attendanceWork',()=>({
  readWorkSettings:mocks.read,saveWork:mocks.save,findWorkReceipts:mocks.find,
}));
vi.mock('next/navigation',()=>({useSearchParams:()=>mocks.params,useRouter:()=>mocks.router}));
vi.mock('@/context/WorkspaceContext',()=>({useWorkspace:()=>({currentOrg:{id:'office',name:'合成事業所'}})}));
vi.mock('@/features/attendance/AttendanceNavigation',async()=>{
  const {createContext}=await import('react');
  return {OfficeChanged:createContext(null),useAttendancePermission:()=>({owner:false,work_settings:true,attendance:true})};
});
vi.mock('@/features/attendance/AttendanceSettingsPanel',()=>({AttendanceSettingsPanel:()=>null}));
vi.mock('../payroll/PayrollSettingsPage',()=>({PayrollSettingsPage:()=>null}));
const rule=(effectiveFrom:string,at:string,weeklyHours=40)=>({effectiveFrom,at,weeklyHours,weekStart:1,premiumStart:1,holiday:0});
const future=rule('2027-02-01','2027-01-02T12:00:00Z');
const prior=rule('2026-12-31','2027-01-01T12:00:00Z',44);
const snapshot=(rules:ReturnType<typeof rule>[])=>({ok:true,data:{pin:'a'.repeat(64),rules,holidays:[],staff:[],limits:[],grants:[]}});
const editor=(ruleDate:string)=>{
  mocks.params=new URLSearchParams({settingsPane:'rules',ruleDate});
  return <ThemeProvider theme={theme}><AttendanceSettingsWorkspace initialPane="rules"/></ThemeProvider>;
};
beforeEach(()=>{vi.resetAllMocks();mocks.read.mockResolvedValue(snapshot([future]));mocks.save.mockResolvedValue({ok:true,data:[{status:'applied'}]})});
afterEach(cleanup);

async function select(label:string,option:string) {
  fireEvent.mouseDown(screen.getByRole('combobox',{name:new RegExp(label)}));
  fireEvent.click(await screen.findByRole('option',{name:option}));
}

it('shows the missing applicable rule even with a future version and requires actual user input before saving', async()=>{
  mocks.read.mockResolvedValueOnce(snapshot([future])).mockResolvedValue(snapshot([future,prior]));
  render(editor('2026-12-31'));
  expect(await screen.findByText(/対象日に適用する勤務規則が未設定/)).toBeTruthy();
  expect(screen.getByLabelText<HTMLInputElement>(/適用開始日/).value).toBe('');
  expect(screen.getByRole<HTMLButtonElement>('button',{name:'勤務規則を保存'}).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/適用開始日/),{target:{value:'2026-12-31'}});
  await select('週の起算日','月曜日');
  await select('週の上限','44時間（特例適用時）');
  fireEvent.change(screen.getByLabelText(/割増月の起算日/),{target:{value:'1'}});
  await select('法定休日','日曜日');
  fireEvent.click(screen.getByRole('button',{name:'勤務規則を保存'}));
  await waitFor(()=>expect(mocks.save).toHaveBeenCalledExactlyOnceWith('office',[
    expect.objectContaining({operation:'settings',pin:'a'.repeat(64),command:{
      kind:'rule',regime:'ordinary',effectiveFrom:'2026-12-31',weekStart:1,weeklyHours:44,premiumStart:1,holiday:0,
    }}),
  ]));
  expect(await screen.findByText(/適用中の版\s+2026-12-31から/)).toBeTruthy();
});

it('presents the applicable latest version before exposing a blank edit form',async()=>{
  const newest=rule('2026-12-31','2027-01-02T12:00:00Z');
  mocks.read.mockResolvedValue(snapshot([future,prior,newest]));
  render(editor('2027-01-15'));
  await screen.findByText(/適用中の版\s+2026-12-31から/);
  expect(screen.getByText(/月曜起算・週40時間\s+割増月は1日起算/)).toBeTruthy();
  expect(screen.queryByRole('button',{name:'勤務規則を保存'})).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'勤務規則を改定・訂正'}));
  expect(screen.getByLabelText<HTMLInputElement>(/適用開始日/).value).toBe('');
  expect(screen.getByRole<HTMLButtonElement>('button',{name:'勤務規則を保存'}).disabled).toBe(true);
  expect(mocks.save).not.toHaveBeenCalled();
});

it('opens the existing holiday editor for the known staff and date, not the whole office', async () => {
  const staff='60000000-0000-4000-8000-000000000001';
  const data=snapshot([{...prior,holiday:-1}]);
  const payload={...data,data:{...data.data,staff:[{id:staff,name:'合成職員'}]}};
  mocks.read.mockResolvedValue(payload);
  const view=editor('2027-01-15');
  mocks.params.set('staff',staff);
  render(view);
  expect(await screen.findByText(/法定休日区分は未指定/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'対象日の休日を指定'}));
  expect(screen.getByRole('combobox',{name:'休日を指定する職員'}).textContent).toContain('合成職員');
  expect(screen.getByLabelText<HTMLInputElement>(/^休日指定日/).value).toBe('2027-01-15');
  await select('休日区分','法定休日');
  fireEvent.change(screen.getByLabelText(/指定理由/),{target:{value:'合成規程の確認'}});
  fireEvent.click(screen.getByRole('button',{name:'休日指定を保存'}));
  await waitFor(()=>expect(mocks.save).toHaveBeenCalledExactlyOnceWith('office',[
    expect.objectContaining({operation:'settings',pin:'a'.repeat(64),command:{
      kind:'holiday',effectiveFrom:'2027-01-15',statutory:true,reason:'合成規程の確認',staffId:staff,
    }}),
  ]));
});

it('does not carry an old holiday draft to a different explicitly linked person and date', async () => {
  const staff='60000000-0000-4000-8000-000000000001';
  const other='60000000-0000-4000-8000-000000000002';
  const data=snapshot([{...prior,holiday:-1}]);
  mocks.read.mockResolvedValue({...data,data:{...data.data,staff:[{id:staff,name:'合成職員A'},{id:other,name:'合成職員B'}]}});
  mocks.params=new URLSearchParams({settingsPane:'individual',ruleDate:'2027-01-15',staff});
  const element=()=> <ThemeProvider theme={theme}><AttendanceSettingsWorkspace/></ThemeProvider>;
  const view=render(element());
  const date=await screen.findByLabelText<HTMLInputElement>(/^休日指定日/);
  expect(date.value).toBe('2027-01-15');
  fireEvent.change(screen.getByLabelText(/指定理由/),{target:{value:'前の対象への合成入力'}});
  mocks.params=new URLSearchParams({settingsPane:'individual',ruleDate:'2027-01-16',staff:other});
  view.rerender(element());
  expect((await screen.findByLabelText<HTMLInputElement>(/^休日指定日/)).value).toBe('2027-01-16');
  expect(screen.getByRole('combobox',{name:'休日を指定する職員'}).textContent).toContain('合成職員B');
  expect(screen.getByLabelText<HTMLInputElement>(/指定理由/).value).toBe('');
  expect(mocks.save).not.toHaveBeenCalled();
});

it('retains the focused unsaved target on re-entry without repurposing the ordinary holiday draft', async () => {
  const staff='60000000-0000-4000-8000-000000000001';
  const other='60000000-0000-4000-8000-000000000002';
  const data=snapshot([{...prior,holiday:-1}]);
  mocks.read.mockResolvedValue({...data,data:{...data.data,staff:[{id:staff,name:'合成職員A'},{id:other,name:'合成職員B'}]}});
  const view=editor('2027-01-15');
  mocks.params.set('staff',staff);
  render(view);
  await screen.findByText(/法定休日区分は未指定/);
  fireEvent.click(screen.getByRole('button',{name:'設定へ戻る'}));
  fireEvent.click(screen.getByRole('button',{name:'休日・休暇・上限'}));
  const date = screen.getByLabelText<HTMLInputElement>(/^休日指定日/);
  fireEvent.change(date,{target:{value:'2027-01-20'}});
  await select('休日を指定する職員','合成職員B（00000002）');
  await select('休日の扱い','事前の振替休日');
  fireEvent.change(screen.getByLabelText(/指定理由/),{target:{value:'一般作業の未保存理由'}});
  fireEvent.click(screen.getByRole('button',{name:'設定へ戻る'}));
  fireEvent.click(screen.getByRole('button',{name:'勤務規則'}));
  fireEvent.click(screen.getByRole('button',{name:'対象日の休日を指定'}));
  expect(screen.getByRole('combobox',{name:'休日を指定する職員'}).textContent).toContain('合成職員A');
  expect(screen.getByLabelText<HTMLInputElement>(/^休日指定日/).value).toBe('2027-01-15');
  expect(screen.getByLabelText<HTMLInputElement>(/指定理由/).value).toBe('');
  expect(screen.queryByLabelText(/振替先・代休日/)).toBeNull();
  expect(screen.getByRole<HTMLButtonElement>('button',{name:'休日指定を保存'}).disabled).toBe(true);
  await select('休日区分','法定休日');
  fireEvent.change(screen.getByLabelText(/指定理由/),{target:{value:'対象日の合成確認'}});
  fireEvent.click(screen.getByRole('button',{name:'設定へ戻る'}));
  fireEvent.click(screen.getByRole('button',{name:'勤務規則'}));
  fireEvent.click(screen.getByRole('button',{name:'対象日の休日を指定'}));
  expect(screen.getByRole('combobox',{name:'休日区分'}).textContent).toContain('法定休日');
  expect(screen.getByLabelText<HTMLInputElement>(/指定理由/).value).toBe('対象日の合成確認');
  expect(screen.getByLabelText<HTMLInputElement>(/^休日指定日/).value).toBe('2027-01-15');
  expect(screen.getByRole('combobox',{name:'休日を指定する職員'}).textContent).toContain('合成職員A');
  expect(mocks.save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'休日指定を保存'}));
  await waitFor(()=>expect(mocks.save).toHaveBeenCalledExactlyOnceWith('office',[
    expect.objectContaining({operation:'settings',command:{kind:'holiday',staffId:staff,
      effectiveFrom:'2027-01-15',statutory:true,reason:'対象日の合成確認'}}),
  ]));
  fireEvent.click(screen.getByRole('button',{name:'設定へ戻る'}));
  fireEvent.click(screen.getByRole('button',{name:'休日・休暇・上限'}));
  expect(screen.getByRole('combobox',{name:'休日を指定する職員'}).textContent).toContain('合成職員B');
  expect(screen.getByLabelText<HTMLInputElement>(/^元の法定休日/).value).toBe('2027-01-20');
  expect(screen.getByLabelText<HTMLInputElement>(/指定理由/).value).toBe('一般作業の未保存理由');
  fireEvent.click(screen.getByRole('button',{name:'設定へ戻る'}));
  fireEvent.click(screen.getByRole('button',{name:'勤務規則'}));
  fireEvent.click(screen.getByRole('button',{name:'対象日の休日を指定'}));
  expect(screen.getByLabelText<HTMLInputElement>(/指定理由/).value).toBe('');
  expect(screen.getByRole<HTMLButtonElement>('button',{name:'休日指定を保存'}).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText(/指定理由/),{target:{value:'破棄する入力'}});
  fireEvent.click(screen.getByRole('button',{name:'入力を破棄'}));
  expect(screen.getByLabelText<HTMLInputElement>(/指定理由/).value).toBe('');
});


it('does not erase a focused holiday draft edited while the previous request is being saved', async () => {
  const staff='60000000-0000-4000-8000-000000000001';
  const data=snapshot([{...prior,holiday:-1}]);
  mocks.read.mockResolvedValue({...data,data:{...data.data,staff:[{id:staff,name:'合成職員'}]}});
  let settle!: (value: unknown) => void;
  mocks.save.mockImplementationOnce(()=>new Promise(resolve=>{settle=resolve;}));
  const view=editor('2027-01-15');
  mocks.params.set('staff',staff);
  render(view);
  await screen.findByText(/法定休日区分は未指定/);
  fireEvent.click(screen.getByRole('button',{name:'対象日の休日を指定'}));
  await select('休日区分','法定休日');
  const reason=screen.getByLabelText<HTMLInputElement>(/指定理由/);
  fireEvent.change(reason,{target:{value:'送信した理由'}});
  fireEvent.click(screen.getByRole('button',{name:'休日指定を保存'}));
  await waitFor(()=>expect(mocks.save).toHaveBeenCalledTimes(1));
  fireEvent.change(reason,{target:{value:'保存中に入力した新しい理由'}});
  settle({ok:true,data:[{status:'applied'}]});
  await waitFor(()=>expect(screen.getByRole<HTMLButtonElement>('button',{name:'休日指定を保存'}).disabled).toBe(false));
  expect(reason.value).toBe('保存中に入力した新しい理由');
  expect(mocks.save).toHaveBeenCalledExactlyOnceWith('office',[expect.objectContaining({
    command:{kind:'holiday',staffId:staff,effectiveFrom:'2027-01-15',statutory:true,reason:'送信した理由'},
  })]);
});
