import { beforeEach,describe,it,expect,vi } from 'vitest';
import type { CloseCaseView } from './closeCaseWeb';
const mocks=vi.hoisted(()=>({
  enabled:vi.fn(()=>true),prepare:vi.fn(),confirm:vi.fn(),inbox:vi.fn(),timeEnabled:vi.fn(()=>true),amountEnabled:vi.fn(()=>true),
  time:vi.fn(),amount:vi.fn(),page:vi.fn(),visit:vi.fn(),workspace:vi.fn(),notFound:vi.fn(()=>{throw new Error('not found');}),
}));
vi.mock('server-only',()=>({}));
vi.mock('next/navigation',()=>({notFound:mocks.notFound}));
vi.mock('@/features/attendance-v2/access/runtimeSwitch',()=>({isAttendanceV2RuntimePermitted:mocks.enabled}));
vi.mock('@/utils/supabase/auth',()=>({createSessionClient:vi.fn()}));
vi.mock('@/utils/supabase/reauth',()=>({issueAttendanceV2PrivilegeDecisionReauth:vi.fn()}));
vi.mock('../../me/readSelfAttendanceWorkspace',()=>({readSelfAttendanceActiveWorkspace:mocks.workspace}));
vi.mock('./closeCaseWeb',()=>({prepareCloseCase:mocks.prepare,confirmCloseCase:mocks.confirm,readMultiOfficeTotals:vi.fn()}));
vi.mock('./inbox/closeInbox',()=>({readCloseInboxEntry:mocks.inbox,closeInboxPath:'/app/attendance-v2/admin/closing/inbox'}));
vi.mock('./CloseCasePanel',()=>({CloseCasePanel:()=>null}));
vi.mock('@/features/attendance-v2/ordinary-calculation/ordinaryCalculationWeb',()=>({ordinaryCalculationEnabled:mocks.timeEnabled,readOrdinaryCalculationReceipt:mocks.time}));
vi.mock('@/features/attendance-v2/ordinary-payroll-candidate/ordinaryPayrollCandidateWeb',()=>({ordinaryPayrollCandidateEnabled:mocks.amountEnabled,readOrdinaryPayrollCandidateReceipt:mocks.amount}));
vi.mock('../../initial-reviews/workbench/pendingReviewPorts',()=>({pendingReviewPorts:{readWorkspace:mocks.workspace,permitted:mocks.enabled}}));
vi.mock('../../initial-reviews/workbench/pendingReviewWeb',()=>({readPendingReviewPage:mocks.page}));
vi.mock('@/features/attendance-v2/visit-duty/visitDutyPorts',()=>({readVisitReviewAdmission:mocks.visit}));
vi.mock('../identity/additional/additionalIdentityWeb',()=>({pinWorkspace:(w:{scope:string})=>w.scope}));
import { readClosingReturn, renderCloseCase } from './closeCasesRoute';
const caseId='00000000-0000-4000-8000-000000000001',month='2026-06',day='2026-06-03';
const source={pin:{expectedWorkspace:'same',expectedTicket:'current'},view:{status:'finalized'}};
const receipt={workspace:'same',deadline:Date.now()+100000,view:{periodStart:month+'-01',periodEndExclusive:'2026-07-01'}};
const incomplete:CloseCaseView={status:'incomplete',workerLabel:'合成職員',officeLabel:'合成事業所',expiresAt:'2099-07-01',
  periodStart:'2026-06-01',periodEndExclusive:'2026-07-01',missingDays:1,confirmedWorkedSeconds:null,
  canReauthenticateWithPassword:true,days:[{day,state:'unconfirmed',confirmedWorkedSeconds:null}]};
beforeEach(()=>{
  vi.resetAllMocks();
  mocks.enabled.mockReturnValue(true);mocks.timeEnabled.mockReturnValue(true);mocks.amountEnabled.mockReturnValue(true);
  mocks.notFound.mockImplementation(()=>{throw new Error('not found');});mocks.prepare.mockResolvedValue(source);
  mocks.time.mockResolvedValue(receipt);mocks.amount.mockResolvedValue(null);
});
describe('closing page navigation admission',()=>{
  it.each(['nonwork','month'] as const)('rechecks the independently assigned inbox after confirming a %s ticket',async lane=>{
    const inboxHref='/app/attendance-v2/admin/closing/inbox';
    const active={workspace:'same',deadline:Date.now()+30000,available:true};
    mocks.prepare.mockImplementation(async(_lane,_id,_ports,beforeRecheck)=>{
      await beforeRecheck('same');
      return {...source,view:{status:'ready',canReauthenticateWithPassword:true}};
    });
    mocks.inbox.mockResolvedValue(active);
    mocks.confirm.mockResolvedValue('confirmed');
    const page=await renderCloseCase(lane,caseId);
    expect(page.props.inboxHref).toBe(inboxHref);
    expect(await page.props.action('idle',new FormData())).toEqual({outcome:'confirmed',inboxHref});
    expect(mocks.inbox).toHaveBeenCalledTimes(2);
    for(const denied of [null,{...active,deadline:Date.now()-1},{...active,workspace:'other'}]){
      mocks.inbox.mockResolvedValueOnce(active).mockResolvedValueOnce(denied);
      const pinned=await renderCloseCase(lane,caseId);
      expect((await pinned.props.action('idle',new FormData())).inboxHref).toBeUndefined();
    }
    mocks.inbox.mockRejectedValue(new Error('sensitive'));
    const failed=await renderCloseCase(lane,caseId);
    expect(failed.props.inboxHref).toBeUndefined();
    expect(await failed.props.action('idle',new FormData())).toEqual({outcome:'confirmed',inboxHref:undefined});
  });
  it('does not recover a ticket when the inbox probe saw another workspace',async()=>{
    mocks.prepare.mockImplementation(async(_lane,_id,_ports,beforeRecheck)=>{
      await beforeRecheck('same');
      return source;
    });
    mocks.workspace.mockResolvedValueOnce({scope:'other'}).mockResolvedValue({scope:'same'});
    mocks.inbox.mockImplementation(async ports=>{expect(await ports.workspace()).toBeNull();return null;});
    await expect(renderCloseCase('nonwork',caseId)).rejects.toThrow('not found');
    expect(mocks.confirm).not.toHaveBeenCalled();
  });
  it('calls candidate readers only for a finalized month; only a matching independent receipt supplies a link',async()=>{
    const el=await renderCloseCase('month',caseId,{month});
    expect(mocks.time).toHaveBeenCalledWith(caseId);expect(mocks.amount).toHaveBeenCalledWith(caseId);
    expect(mocks.prepare).toHaveBeenCalledTimes(2);
    expect(el.props.navigation).toMatchObject({timeHref:'/app/attendance-v2/admin/ordinary-calculation/'+caseId,amountHref:undefined});
    expect(mocks.confirm).not.toHaveBeenCalled();
    vi.clearAllMocks();mocks.prepare.mockResolvedValue({...source,view:incomplete});
    await renderCloseCase('month',caseId);
    expect(mocks.time).not.toHaveBeenCalled();expect(mocks.amount).not.toHaveBeenCalled();expect(mocks.page).not.toHaveBeenCalled();
    expect(mocks.visit).not.toHaveBeenCalled();
  });
  it('rejects changed source scope even when the sibling receipt was denied',async()=>{
    mocks.time.mockResolvedValue(null);
    mocks.prepare.mockResolvedValueOnce(source).mockResolvedValueOnce({...source,pin:{...source.pin,expectedWorkspace:'different'}});
    await expect(renderCloseCase('month',caseId)).rejects.toThrow('not found');
  });
  it('only probes the selected missing date and restricts the native review read to the original workspace',async()=>{
    mocks.prepare.mockResolvedValue({...source,view:incomplete});
    mocks.workspace.mockResolvedValue({scope:'other'});
    mocks.page.mockImplementation(async ports=>{expect(await ports.readWorkspace()).toBeNull();return null;});
    await expect(renderCloseCase('month',caseId,{checkDay:day})).rejects.toThrow('not found');
    mocks.workspace.mockResolvedValue({scope:'same'});
    mocks.page.mockResolvedValueOnce(null);
    const denied=await renderCloseCase('month',caseId,{checkDay:day});
    expect(mocks.page).toHaveBeenCalledWith(expect.anything(),{month,workDate:day});
    expect(denied.props.navigation.dayReview.href).toBeUndefined();
    mocks.workspace.mockResolvedValue({scope:'same'});
    mocks.page.mockImplementation(async ports=>{expect(await ports.readWorkspace()).toEqual({scope:'same'});return {status:'ready',cases:[{kind:'initial',workerLabel:'合成職員A'},{kind:'correction',caseId:'private-id'}],nextCaseId:null};});
    const allowed=await renderCloseCase('month',caseId,{checkDay:day});
    expect(allowed.props.navigation.dayReview.summary).toEqual({day,initial:1,correction:1,hasMore:false});
    expect(JSON.stringify(allowed.props.navigation)).not.toMatch(/合成職員A|private-id/);
    expect(allowed.props.navigation.dayReview.href).toContain('workDate='+day);
    expect(mocks.time).not.toHaveBeenCalled();expect(mocks.amount).not.toHaveBeenCalled();
  });
  it('offers a visit queue independently of a manual queue for exactly one missing day',async()=>{
    mocks.prepare.mockResolvedValue({...source,view:incomplete});
    mocks.page.mockResolvedValue(null);
    mocks.workspace.mockResolvedValue({scope:'same'});
    mocks.visit.mockImplementationOnce(async(date,scope,readWorkspace)=>{
      expect(scope).toBe('same');
      expect(await readWorkspace()).toEqual({scope:'same'});
      return date;
    });
    const allowed=await renderCloseCase('month',caseId,{checkDay:day});
    expect(allowed.props.navigation.dayReview.href).toBeUndefined();
    expect(allowed.props.navigation.dayReview.visitHref).toBe('/app/attendance-v2/admin/visit-duty?date='+day);
    expect(mocks.prepare).toHaveBeenCalledTimes(2);
    mocks.visit.mockResolvedValueOnce('2026-06-04');
    expect((await renderCloseCase('month',caseId,{checkDay:day})).props.navigation.dayReview.visitHref).toBeUndefined();
    await renderCloseCase('month',caseId,{checkDay:'2026-06-04'});
    expect(mocks.visit).toHaveBeenCalledTimes(2);
    expect(mocks.confirm).not.toHaveBeenCalled();
  });
  it('requires a stable workspace and current closing ticket even if a visit queue was available',async()=>{
    mocks.prepare.mockResolvedValue({...source,view:incomplete});
    mocks.workspace.mockResolvedValueOnce({scope:'other'}).mockResolvedValue({scope:'same'});
    mocks.visit.mockImplementationOnce(async(date,_scope,readWorkspace)=>{
      expect(await readWorkspace()).toBeNull();
      return date;
    });
    await expect(renderCloseCase('month',caseId,{checkDay:day})).rejects.toThrow('not found');
    mocks.visit.mockResolvedValueOnce(day);
    mocks.prepare.mockResolvedValueOnce({...source,view:incomplete})
      .mockResolvedValueOnce({...source,view:incomplete,pin:{...source.pin,expectedTicket:'changed'}});
    await expect(renderCloseCase('month',caseId,{checkDay:day})).rejects.toThrow('not found');
  });
  it('does not recover a closing screen after a transient mismatch during day discovery',async()=>{
    mocks.prepare.mockResolvedValue({...source,view:incomplete});
    mocks.workspace.mockResolvedValue({scope:'same'}).mockResolvedValueOnce({scope:'same'}).mockResolvedValueOnce({scope:'other'});
    mocks.page.mockImplementation(async ports=>{
      expect(await ports.readWorkspace()).toEqual({scope:'same'});
      expect(await ports.readWorkspace()).toBeNull();
      return null;
    });
    await expect(renderCloseCase('month',caseId,{month,checkDay:day})).rejects.toThrow('not found');
    expect(mocks.visit).not.toHaveBeenCalled();
    expect(mocks.confirm).not.toHaveBeenCalled();
  });
  it('uses only the admitted nonwork case for readback and omits monthly navigation', async () => {
    mocks.prepare.mockResolvedValue({
      pin: { ...source.pin, caseId, lane: 'nonwork' },
      view: { status: 'ready', workDate: day, canReauthenticateWithPassword: true },
    });
    const el = await renderCloseCase('nonwork', caseId, { month, checkDay: day });
    expect(el.props.nonworkReadbackHref).toBe('/app/attendance-v2/admin/closing/nonwork/' + caseId);
    expect(el.props.navigation).toBeUndefined();
    expect(mocks.time).not.toHaveBeenCalled();
    expect(mocks.amount).not.toHaveBeenCalled();
    expect(mocks.page).not.toHaveBeenCalled();
    expect(mocks.visit).not.toHaveBeenCalled();
    expect(mocks.confirm).not.toHaveBeenCalled();
  });
  it('OFF rejects before secondary probes',async()=>{
    mocks.enabled.mockReturnValue(false);
    await expect(renderCloseCase('month',caseId)).rejects.toThrow('not found');
    expect(mocks.time).not.toHaveBeenCalled();expect(mocks.amount).not.toHaveBeenCalled();expect(mocks.page).not.toHaveBeenCalled();
  });
});

it('does not reuse the password form across fresh tickets for the same close case',async()=>{
  const view={...incomplete,status:'ready',canReauthenticateWithPassword:true};
  mocks.prepare.mockResolvedValue({...source,view});
  const first=await renderCloseCase('month',caseId);
  mocks.prepare.mockResolvedValue({view,pin:{...source.pin,expectedTicket:'replacement'}});
  const second=await renderCloseCase('month',caseId);
  expect(first.props.action).toBeTypeOf('function');
  expect(second.props.action).toBeTypeOf('function');
  expect(first.key).not.toBe(second.key);
  expect(mocks.confirm).not.toHaveBeenCalled();
});

it('admits only a day still missing from the exact month ticket for the review return',async()=>{
  const after='00000000-0000-4000-8000-000000000002';
  mocks.prepare.mockResolvedValue({...source,view:incomplete});
  expect(await readClosingReturn(caseId,day,after)).toEqual({workspace:'same',
    href:'/app/attendance-v2/admin/closing/approved-month/'+caseId+'?month='+month+'&after='+after+'&checkDay='+day+'#closing-day-review'});
  expect(mocks.prepare).toHaveBeenCalledWith('month',caseId,expect.anything());
  expect(await readClosingReturn(caseId,'2026-06-04')).toBeNull();
  mocks.prepare.mockResolvedValue(source);
  expect(await readClosingReturn(caseId,day)).toBeNull();
  mocks.prepare.mockResolvedValue(null);
  expect(await readClosingReturn(caseId,day)).toBeNull();
  expect(mocks.confirm).not.toHaveBeenCalled();
  expect(mocks.page).not.toHaveBeenCalled();
});
