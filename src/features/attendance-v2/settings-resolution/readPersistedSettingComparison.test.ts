import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readPersistedAttendanceSettingComparison } from './readPersistedSettingComparison';

const mock = vi.hoisted(() => ({ user:vi.fn(),create:vi.fn(),rpc:vi.fn() }));
vi.mock('@/utils/supabase/auth',()=>({ getAuthedUser:mock.user,createSessionClient:mock.create }));
const id=(n:number)=>`a2840000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const selection={ organizationId:id(1),grantVersion:2,onDate:'2026-12-22' };
const head={ ...selection,actorId:id(3),mode:'comparison',modeVersion:1,headVersion:3,version:4,axis:'workplace',label:'schedule-rules' };
const origins=[{ layer:'group',from:'2026-01-01',until:null }];
const evidence={ head,state:'comparison-only',value:0,origins };
const args={ p_organization_id:id(1),p_selection:2,p_on_date:'2026-12-22' };
const stale={ status:'unresolved',reason:'snapshot-mismatch' };

describe('persisted comparison minimal API',()=>{
  beforeEach(()=>{
    vi.resetAllMocks();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','true');
    mock.user.mockResolvedValue({ id:id(3) });
    mock.create.mockResolvedValue({ rpc:mock.rpc });
    mock.rpc.mockImplementation(async name=>({
      data:name==='read_attendance_v2_setting_comparison_value' ? evidence : head,error:null,
    }));
  });
  afterEach(()=>vi.unstubAllEnvs());

  it('OFF precedes input inspection, auth and network',async()=>{
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED',undefined);
    const unreadable={ ...selection,get organizationId():string { throw new Error('must not inspect'); } };
    await expect(readPersistedAttendanceSettingComparison(unreadable)).resolves.toEqual({ status:'off' });
    expect(mock.user).not.toHaveBeenCalled();
  });
  it.each([0,false])('returns only verified non-sensitive scalar %s and sanitized origin',async value=>{
    mock.rpc.mockResolvedValueOnce({ data:{ ...evidence,value },error:null });
    await expect(readPersistedAttendanceSettingComparison(selection)).resolves.toEqual({ status:'comparison-only',value,origins });
    expect(mock.rpc).toHaveBeenNthCalledWith(1,'read_attendance_v2_setting_comparison_value',args);
    expect(mock.rpc).toHaveBeenNthCalledWith(2,'read_attendance_v2_setting_comparison_head',args);
    expect(mock.user).toHaveBeenCalledTimes(2);
  });
  it.each(['projection-held','configuration-held','priority-held','unset'])('keeps %s separate from zero',async state=>{
    mock.rpc.mockResolvedValueOnce({ data:{ head,state },error:null });
    await expect(readPersistedAttendanceSettingComparison(selection)).resolves.toEqual({ status:'unresolved',reason:state });
  });
  it.each([
    { actorId:id(4) },{ organizationId:id(4) },{ onDate:'2026-12-21' },{ grantVersion:9 },
    { axis:'employment-contract' },{ axis:'payroll-contract' },{ axis:'permission-scope' },
  ])('withholds signed-looking but mismatched or nonpublic scalar evidence: %j',async change=>{
    mock.rpc.mockResolvedValueOnce({ data:{ ...evidence,head:{ ...head,...change } },error:null });
    await expect(readPersistedAttendanceSettingComparison(selection)).resolves.toEqual(stale);
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
  it.each([
    { source:id(10) },{ targetId:id(10) },{ value:'classified text' },
    { origins:[{ ...origins[0],sourceId:id(10) }] },
    { state:'projection-held',value:1 },
  ])('public parser refuses any extra raw or private evidence %j',async change=>{
    mock.rpc.mockResolvedValueOnce({ data:{ ...evidence,...change },error:null });
    await expect(readPersistedAttendanceSettingComparison(selection)).resolves.toEqual({ status:'unresolved',reason:'read-failed' });
  });
  it.each([{ headVersion:20 },{ grantVersion:20 },{ modeVersion:20 },{ version:20 },{ axis:'employer-staff' }])
  ('holds on changed actor/gate/head or selected version %j',async change=>{
    mock.rpc.mockResolvedValueOnce({ data:evidence,error:null }).mockResolvedValueOnce({ data:{ ...head,...change },error:null });
    await expect(readPersistedAttendanceSettingComparison(selection)).resolves.toEqual(stale);
  });
  it.each([
    { headVersion:20 },{ modeVersion:20 },{ actorId:id(8) },{ axis:'employment-contract' as const },
    { label:'display-rules' as const },
  ])('holds values from a different verified listing even if the item is internally consistent: %j',async delta=>{
    const expected = { actorId:id(3),axis:'workplace' as const,label:'schedule-rules' as const,modeVersion:1,headVersion:3 };
    await expect(readPersistedAttendanceSettingComparison(selection,{ ...expected,...delta })).resolves.toEqual(stale);
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
  it.each([
    { from:'2026-12-23',until:null },{ from:'2026-12-01',until:'2026-12-22' },
  ])('does not publish a number when any effective source is outside the selected day: %j',async range=>{
    mock.rpc.mockResolvedValueOnce({ data:{ ...evidence,origins:[origins[0],{ layer:'group',...range }] },error:null });
    await expect(readPersistedAttendanceSettingComparison(selection)).resolves.toEqual(stale);
    expect(mock.rpc).toHaveBeenCalledTimes(1);
  });
  it('includes the first effective day and rejects an in-flight result after OFF',async()=>{
    mock.rpc.mockResolvedValueOnce({ data:{ ...evidence,origins:[{ layer:'group',from:selection.onDate,until:'2026-12-23' }] },error:null });
    await expect(readPersistedAttendanceSettingComparison(selection)).resolves.toMatchObject({ status:'comparison-only',value:0 });
    mock.rpc.mockResolvedValueOnce({ data:evidence,error:null }).mockImplementationOnce(async()=>{
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','false');
      return { data:head,error:null };
    });
    await expect(readPersistedAttendanceSettingComparison(selection)).resolves.toEqual({ status:'off' });
  });
  it('holds unauthorized data and never reuses earlier grant after actor changes',async()=>{
    mock.rpc.mockResolvedValueOnce({ data:null,error:null });
    await expect(readPersistedAttendanceSettingComparison(selection)).resolves.toEqual({ status:'unresolved',reason:'authorization' });
    mock.user.mockResolvedValueOnce({ id:id(3) }).mockResolvedValueOnce({ id:id(4) });
    await expect(readPersistedAttendanceSettingComparison(selection)).resolves.toEqual({ status:'unresolved',reason:'authorization' });
    expect(mock.rpc).toHaveBeenCalledTimes(2);
  });
});
