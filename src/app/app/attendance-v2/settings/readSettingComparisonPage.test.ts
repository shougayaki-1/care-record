import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readSettingComparisonPage } from './readSettingComparisonPage';

const mocks = vi.hoisted(() => ({ auth:vi.fn(),session:vi.fn(),profile:vi.fn(),rpc:vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser:mocks.auth,createSessionClient:mocks.session }));

const id = (n: number) => `a2840000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const [organizationId,actorId,targetId,other] = [1,2,3,4].map(id);
const date = '2026-12-22';
const choice = {
  organizationId,actorId,targetId,axis:'employment-contract',key:'contractMinutes',
  modeVersion:11,grantVersion:12,headVersion:13,
};
const head = {
  ...choice, onDate:date,mode:'comparison',version:14,ruleVersion:id(5),contextVersion:id(6),
  coverageFrom:'2026-01-01',coverageUntil:null,valueKind:'integer',allowedLayers:['organization'],
  expectedCandidates:1,expectedPriorities:0,
};
const row = { sourceId:id(7),revisionId:id(8),layer:'organization',from:'2026-01-01',until:null,local:{ kind:'set',value:0 } };
const native = (name: string) => {
  if (name === 'list_attendance_v2_setting_comparison_selections') return { data:[choice],error:null };
  if (name === 'read_attendance_v2_setting_comparison_snapshot') return { data:{ head,entries:[row],priorities:[] },error:null };
  if (name === 'read_attendance_v2_setting_comparison_head') return { data:head,error:null };
  throw new Error('Unexpected RPC');
};
describe('read-only comparison settings date page', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','true');
    mocks.auth.mockResolvedValue({ id:actorId });
    mocks.profile.mockResolvedValue({ data:{ last_organization_id:organizationId },error:null });
    mocks.session.mockResolvedValue({ rpc:mocks.rpc,from:()=>({
      select:()=>({ eq:()=>({ maybeSingle:mocks.profile }) }),
    }) });
    mocks.rpc.mockImplementation(async name=>native(name));
  });
  afterEach(() => vi.unstubAllEnvs());

  it('OFF means no database, session, or browser input reading', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','false');
    await expect(readSettingComparisonPage(date)).resolves.toEqual({ kind:'hidden' });
    expect(mocks.auth).not.toHaveBeenCalled();
  });
  it('connects real stored resolver with fresh listed scope and exposes no UUIDs or revisions', async () => {
    const view = await readSettingComparisonPage(date);
    expect(view).toEqual({
      kind:'ready',date,rows:[{ key:choice.key,axisLabel:'雇用契約',value:'0',
        source:[{ layer:'法人共通',from:'2026-01-01',until:null }] }],
    });
    expect(JSON.stringify(view)).not.toContain('a2840000-');
    expect(mocks.rpc).toHaveBeenNthCalledWith(1,'list_attendance_v2_setting_comparison_selections',{ p_organization_id:organizationId });
    expect(mocks.rpc).toHaveBeenNthCalledWith(2,'read_attendance_v2_setting_comparison_snapshot',{
      p_organization_id:organizationId,p_axis:'employment-contract',p_target_id:targetId,p_item_key:choice.key,p_on_date:date,
    });
    expect(mocks.rpc).toHaveBeenNthCalledWith(3,'read_attendance_v2_setting_comparison_head',expect.objectContaining({ p_on_date:date }));
    expect(mocks.rpc).toHaveBeenNthCalledWith(4,'list_attendance_v2_setting_comparison_selections',{ p_organization_id:organizationId });
  });
  it.each([['2026-02-30'],[''],['0000-01-01'],[['2026-01-01',date]]])('does not read a mutable date selection %j',async raw=>{
    await expect(readSettingComparisonPage(raw)).resolves.toMatchObject({ kind:'invalid-date' });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
  it('never guesses a workspace when the stored preference is missing',async ()=>{
    mocks.profile.mockResolvedValue({ data:{ last_organization_id:null },error:null });
    await expect(readSettingComparisonPage(date)).resolves.toEqual({ kind:'hidden' });
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it('hides ungranted and unrecognized workspace scopes', async () => {
    mocks.rpc.mockResolvedValueOnce({ data:null,error:null });
    await expect(readSettingComparisonPage(date)).resolves.toEqual({ kind:'hidden' });
    mocks.rpc.mockResolvedValueOnce({ data:[{ ...choice, organizationId:other }],error:null });
    await expect(readSettingComparisonPage(date)).resolves.toEqual({ kind:'hidden' });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });
  it('holds over-limit selection sets without truncating or reading contents', async () => {
    mocks.rpc.mockResolvedValueOnce({ data:Array.from({ length:13 },(_,i)=>({ ...choice,targetId:id(70+i) })),error:null });
    await expect(readSettingComparisonPage(date)).resolves.toEqual({ kind:'held',date });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
  it('holds selections of the same item and axis whose targets cannot be distinguished without PII', async () => {
    mocks.rpc.mockResolvedValue({ data:[choice,{ ...choice,targetId:other }],error:null });
    await expect(readSettingComparisonPage(date)).resolves.toEqual({ kind:'ready',date,rows:[
      { key:choice.key,axisLabel:'雇用契約',held:'複数の対象があります。この画面では区別できません。' },
    ] });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });
  it('suppresses prior data when a head version changes after the item was read', async () => {
    mocks.rpc.mockImplementation(async name=>native(name))
      .mockResolvedValueOnce(native('list_attendance_v2_setting_comparison_selections'))
      .mockResolvedValueOnce(native('read_attendance_v2_setting_comparison_snapshot'))
      .mockResolvedValueOnce(native('read_attendance_v2_setting_comparison_head'))
      .mockResolvedValueOnce({ data:[{ ...choice,headVersion:20 }],error:null });
    await expect(readSettingComparisonPage(date)).resolves.toEqual({ kind:'held',date });
  });
  it('suppresses the page if permission is lost before returning', async () => {
    mocks.profile.mockResolvedValueOnce({ data:{ last_organization_id:organizationId },error:null })
      .mockResolvedValueOnce({ data:{ last_organization_id:null },error:null });
    await expect(readSettingComparisonPage(date)).resolves.toEqual({ kind:'hidden' });
  });
  it('keeps free text from persisted sources out of all browser-bound values',async ()=>{
    const typed = { ...head,valueKind:'text' };
    mocks.rpc.mockResolvedValueOnce(native('list_attendance_v2_setting_comparison_selections'))
      .mockResolvedValueOnce({ data:{ head:typed,entries:[{ ...row,local:{ kind:'set',value:'synthetic person' } }],priorities:[] },error:null })
      .mockResolvedValueOnce({ data:typed,error:null });
    const out=await readSettingComparisonPage(date);
    expect(out).toMatchObject({ kind:'ready',rows:[{ held:'この種類の設定値はこの画面で表示しません。' }] });
    expect(JSON.stringify(out)).not.toContain('synthetic person');
  });
});
