// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Page from './page';

const f=vi.hoisted(()=>({permitted:vi.fn(),workspace:vi.fn(),context:vi.fn(),snapshot:vi.fn(),heads:vi.fn(),admission:vi.fn(),readMonth:vi.fn(),notFound:vi.fn(()=>{throw Error('synthetic_not_found');})}));
vi.mock('next/navigation',()=>({notFound:f.notFound}));
vi.mock('@/features/attendance-v2/access/runtimeSwitch',()=>({isAttendanceV2RuntimePermitted:f.permitted}));
vi.mock('./readSelfAttendanceWorkspace',()=>({readSelfAttendanceActiveWorkspace:f.workspace}));
vi.mock('@/features/attendance-v2/access/selfReadContext',()=>({readAttendanceV2SelfContext:f.context}));
vi.mock('@/features/attendance-v2/actual-source/selfActualSourceDay',()=>({readAttendanceV2SelfActualSourceDay:vi.fn()}));
vi.mock('@/features/attendance-v2/actual-source/selfMonthRead',()=>({readAttendanceV2SelfMonthSnapshot:f.snapshot,readAttendanceV2SelfMonthHeads:f.heads}));
vi.mock('./actuals/selfVerifiedActualsPorts',()=>({selfVerifiedActualsPorts:{permitted:f.permitted,readWorkspace:f.workspace,readAdmission:f.admission,readMonth:f.readMonth}}));
const w={actorId:'actor-a',organizationId:'org-a',sessionId:'session-a'};
const context={status:'available-context',actorId:w.actorId,organizationId:w.organizationId,staffId:'staff-a',mode:'formal',projection:'current',modeVersion:2,grantVersion:5};
const input=()=>({searchParams:Promise.resolve({month:'2026-09',organizationId:'ignore',staffId:'ignore',actorId:'ignore'})});
beforeEach(()=>{
 vi.resetAllMocks();f.permitted.mockReturnValue(true);f.workspace.mockResolvedValue(w);f.context.mockResolvedValue(context);
 f.snapshot.mockResolvedValue({status:'unavailable'});f.admission.mockResolvedValue({month:'2026-09',modeVersion:2,grantVersion:12});
 f.notFound.mockImplementation(()=>{throw Error('synthetic_not_found');});
});
afterEach(cleanup);
describe('same-month hub on actual page entry',()=>{
 it('keeps the original session and uses only two scoped admissions for a neutral missing snapshot',async()=>{
  render(await Page(input()));
  expect(f.context.mock.calls).toEqual(Array.from({ length: 3 }, () => [{organizationId:w.organizationId,projection:'current'}]));
  expect(f.admission.mock.calls).toEqual([[w.organizationId,'2026-09-01'],[w.organizationId,'2026-09-01']]);
  expect(f.readMonth).not.toHaveBeenCalled();expect(f.heads).not.toHaveBeenCalled();
  const nav=screen.getByRole('navigation',{name:'この月の本人確認'});
  expect(nav.textContent).toContain('確認済み実働');
  expect(screen.queryByText('0時間0分')).toBeNull();
 });
 it('never replaces the original session on a failed monthly snapshot',async()=>{
  f.workspace.mockResolvedValueOnce(w).mockResolvedValue({...w,sessionId:'session-b'});
  await expect(Page(input())).rejects.toThrow('synthetic_not_found');
  expect(f.context).toHaveBeenCalledTimes(1);expect(f.admission).not.toHaveBeenCalled();
 });
 it('rejects a transient workspace switch during the navigation probe even if the original session returns',async()=>{
  f.admission.mockImplementationOnce(async()=>{
   f.workspace.mockResolvedValueOnce({...w,sessionId:'session-b'}).mockResolvedValue(w);
   return {month:'2026-09',modeVersion:2,grantVersion:12};
  });
  await expect(Page(input())).rejects.toThrow('synthetic_not_found');
  expect(f.admission).toHaveBeenCalledTimes(1);
  expect(f.context).toHaveBeenCalledTimes(2);
 });
 it('withholds even neutral navigation after a late change to the original self grant',async()=>{
  f.context.mockResolvedValueOnce(context).mockResolvedValueOnce(context).mockResolvedValue({...context,grantVersion:6});
  await expect(Page(input())).rejects.toThrow('synthetic_not_found');
  expect(f.admission).toHaveBeenCalledTimes(2);expect(f.context).toHaveBeenCalledTimes(3);
 });
 it('rejects global OFF before any workspace, native, or navigation read',async()=>{
  f.permitted.mockReturnValue(false);
  await expect(Page(input())).rejects.toThrow('synthetic_not_found');
  expect(f.workspace).not.toHaveBeenCalled();expect(f.context).not.toHaveBeenCalled();expect(f.admission).not.toHaveBeenCalled();
 });
});
