// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import { AttendanceSettingsWorkspace } from '../AttendanceSettingsWorkspace';

const mocks=vi.hoisted(()=>({read:vi.fn(),save:vi.fn(),find:vi.fn(),params:new URLSearchParams()}));
vi.mock('@/app/actions/attendanceWork',()=>({
  readWorkSettings:mocks.read,saveWork:mocks.save,findWorkReceipts:mocks.find,
}));
vi.mock('next/navigation',()=>({useSearchParams:()=>mocks.params}));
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
