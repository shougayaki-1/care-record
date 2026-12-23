import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readAuthorizedAttendanceV2Entry } from './readAuthorizedEntry';

const mock = vi.hoisted(() => ({ auth:vi.fn(),client:vi.fn(),profile:vi.fn(),rpc:vi.fn() }));
vi.mock('@/utils/supabase/auth',()=>({ getAuthedUser:mock.auth,createSessionClient:mock.client }));

const id = (n:number) => `a2850000-9000-4000-8000-${String(n).padStart(12,'0')}`;
const [organizationId,actorId,staffId,other] = [1,2,3,5].map(id);
const own = { organizationId,actorId,staffId,mode:'formal',projection:'current',modeVersion:17,grantVersion:21 };
const onlyCompare = { ...own,mode:'comparison',projection:'comparison' };
const setting = {
  organizationId,actorId, axis:'workplace',label:'schedule-rules',
  modeVersion:17,grantVersion:23,headVersion:30,
};
const hidden = { kind:'hidden' };
const ok = (data:unknown)=>({ data,error:null });
const allowed = { kind:'available',selfCurrent:true,selfComparison:true,settings:'unavailable' };
function useReads(options: { self?: (projection:string) => unknown; settings?: () => unknown } = {}) {
  mock.rpc.mockImplementation(async (name,args)=>{
    expect(args.p_organization_id).toBe(organizationId);
    if(name==='read_attendance_v2_self_context') return ok(options.self?.(args.p_projection) ?? null);
    if(name==='list_attendance_v2_setting_comparison_selections') return ok(options.settings?.() ?? null);
    throw new Error('Unexpected RPC; a navigation screen never reads values');
  });
}

describe('V2 navigation without implied access',()=>{
  beforeEach(()=>{
    vi.resetAllMocks();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','true');
    mock.auth.mockResolvedValue({ id:actorId });
    mock.profile.mockResolvedValue(ok({ last_organization_id:organizationId }));
    mock.client.mockResolvedValue({ rpc:mock.rpc,from:()=>({ select:()=>({ eq:()=>({ maybeSingle:mock.profile }) }) }) });
    useReads({self:projection=>({ ...own,projection })});
  });
  afterEach(()=>vi.unstubAllEnvs());

  it('OFF occurs before profile or native rights reads',async()=>{
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','FALSE');
    await expect(readAuthorizedAttendanceV2Entry()).resolves.toEqual(hidden);
    expect(mock.auth).not.toHaveBeenCalled();
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it('shows only self rights from explicit native current and comparison admission',async()=>{
    const result=await readAuthorizedAttendanceV2Entry();
    expect(result).toEqual(allowed);
    expect(JSON.stringify(result)).not.toContain('a2850000');
    expect(mock.profile).toHaveBeenCalledTimes(3);
    expect(mock.rpc.mock.calls.map(([name])=>name).sort()).toEqual([
      'list_attendance_v2_setting_comparison_selections','list_attendance_v2_setting_comparison_selections',
      'read_attendance_v2_self_context','read_attendance_v2_self_context',
      'read_attendance_v2_self_context','read_attendance_v2_self_context',
    ]);
  });
  it('a scoped settings grant neither enables self nor uses V1/admin authority',async()=>{
    useReads({settings:()=>[setting]});
    await expect(readAuthorizedAttendanceV2Entry()).resolves.toEqual({
      kind:'available',selfCurrent:false,selfComparison:false,settings:'available',
    });
  });
  it('leaves the unmatched self comparison route as explanation, not a current read',async()=>{
    useReads({self:p=>p==='comparison' ? onlyCompare : null,settings:()=>[setting]});
    await expect(readAuthorizedAttendanceV2Entry()).resolves.toEqual({
      kind:'available',selfCurrent:false,selfComparison:true,settings:'available',
    });
  });
  it('supports no guessing when preference or explicit grants are absent',async()=>{
    useReads();
    await expect(readAuthorizedAttendanceV2Entry()).resolves.toEqual(hidden);
    expect(mock.rpc).toHaveBeenCalledTimes(3);
    mock.rpc.mockClear();
    mock.profile.mockResolvedValue(ok({ last_organization_id:null }));
    await expect(readAuthorizedAttendanceV2Entry()).resolves.toEqual(hidden);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it('rejects mixed mode receipts rather than allowing both navigation links after a transition',async()=>{
    useReads({self:p=>({ ...own,projection:p }),settings:()=>[setting]});
    await expect(readAuthorizedAttendanceV2Entry()).resolves.toEqual(hidden);
  });
  it('holds the settings link rather than silently truncating view grants',async()=>{
    useReads({settings:()=>Array.from({length:13},(_,n)=>({ ...setting,grantVersion:70+n }))});
    await expect(readAuthorizedAttendanceV2Entry()).resolves.toEqual({
      kind:'available',selfCurrent:false,selfComparison:false,settings:'held',
    });
  });
  it('rejects a wrong organization or actor even when all other data looks valid',async()=>{
    useReads({self:p=>({ ...own,actorId:other,projection:p }),settings:()=>[{ ...setting,organizationId:other }]});
    await expect(readAuthorizedAttendanceV2Entry()).resolves.toEqual(hidden);
  });
  it('refuses stale link evidence after grant withdrawal or generation change',async()=>{
    let ls = 0;
    useReads({settings:()=>{ ls++;return [{ ...setting, grantVersion:23+ls }]; }});
    await expect(readAuthorizedAttendanceV2Entry()).resolves.toEqual(hidden);
  });
  it('refuses a changed settings head independently of grant epoch, and never accepts fields extra to the approved listing',async()=>{
    let ls=0;
    useReads({settings:()=>[{ ...setting,headVersion:30+ls++ }]});
    await expect(readAuthorizedAttendanceV2Entry()).resolves.toEqual(hidden);
    useReads({settings:()=>[{ ...setting,privateValue:'should never be accepted' }]});
    await expect(readAuthorizedAttendanceV2Entry()).resolves.toEqual(hidden);
  });
  it('permits a stable exact settings grant set even if enumeration order varies',async()=>{
    let ls=0;
    const grants=[setting,{ ...setting,grantVersion:80,headVersion:null }];
    useReads({settings:()=>ls++===0 ? grants : [...grants].reverse()});
    await expect(readAuthorizedAttendanceV2Entry()).resolves.toEqual({
      kind:'available',selfCurrent:false,selfComparison:false,settings:'available',
    });
  });
  it('does not start dedicated reads if OFF arrived while resolving workspace',async()=>{
    mock.profile.mockImplementationOnce(async()=>{
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','false');
      return ok({ last_organization_id:organizationId });
    });
    await expect(readAuthorizedAttendanceV2Entry()).resolves.toEqual(hidden);
    expect(mock.rpc).not.toHaveBeenCalled();
  });
  it('discards otherwise valid choices when the final actor/workspace check fails',async()=>{
    mock.profile.mockResolvedValueOnce(ok({ last_organization_id:organizationId }))
      .mockResolvedValueOnce(ok({ last_organization_id:organizationId }))
      .mockResolvedValueOnce(ok({ last_organization_id:other }));
    await expect(readAuthorizedAttendanceV2Entry()).resolves.toEqual(hidden);
    expect(mock.rpc).toHaveBeenCalledTimes(6);
  });
  it('does not follow a changing stored workspace mid-response',async()=>{
    mock.profile.mockResolvedValueOnce(ok({ last_organization_id:organizationId }))
      .mockResolvedValueOnce(ok({ last_organization_id:other }));
    await expect(readAuthorizedAttendanceV2Entry()).resolves.toEqual(hidden);
    expect(mock.rpc).toHaveBeenCalledTimes(3);
  });
});
