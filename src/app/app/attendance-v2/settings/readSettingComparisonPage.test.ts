import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readSettingComparisonPage } from './readSettingComparisonPage';

const mocks = vi.hoisted(() => ({ auth:vi.fn(),session:vi.fn(),profile:vi.fn(),rpc:vi.fn() }));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser:mocks.auth,createSessionClient:mocks.session }));

const id = (n: number) => `a2840000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const [organizationId,actorId,other] = [1,2,4].map(id);
const date = '2026-12-22';
const choice = {
  organizationId,actorId,axis:'workplace',label:'schedule-rules',
  modeVersion:11,grantVersion:12,headVersion:13,
};
const head = { ...choice,onDate:date,mode:'comparison',version:14 };
const origins = [{ layer:'organization',from:'2026-01-01',until:null }];
const evidence = { head,state:'comparison-only',value:0,origins };
const native = (name: string) => {
  if (name === 'list_attendance_v2_setting_comparison_selections') return { data:[choice],error:null };
  if (name === 'read_attendance_v2_setting_comparison_value') return { data:evidence,error:null };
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

  it.each([
    ['priority-held','グループの優先順位'], ['configuration-held','適用条件と設定の重複'],
    ['read-failed','設定の取得に失敗'], ['denied','この日の設定値を確認できません'],
    ['snapshot-mismatch','設定の対象または版が一致しません'], ['unset','適用される比較値はありません'],
  ])('holds only the affected item and preserves independent zero and false for %s', async (cause, text) => {
    const entries = [choice, { ...choice, grantVersion: 14, label: 'display-rules' },
      { ...choice, grantVersion: 16, label: 'effective-conditions' }];
    mocks.rpc.mockImplementation(async (name, args) => {
      if (name === 'list_attendance_v2_setting_comparison_selections') return { data: entries, error: null };
      const selected = entries.find(x => x.grantVersion === args.p_selection)!;
      const h = { ...head, ...selected };
      if (name === 'read_attendance_v2_setting_comparison_head') return { data: h, error: null };
      if (selected !== choice) return { data: { ...evidence, head: h, value: selected.grantVersion === 14 ? false : 0 }, error: null };
      if (cause === 'snapshot-mismatch') return { data: { ...evidence, head: { ...h, headVersion: 31 } }, error: null };
      if (cause === 'read-failed' || cause === 'denied') {
        return { data: null, error: { code: cause === 'denied' ? '42501' : '57014', message: 'private details' } };
      }
      return { data: { head: h, state: cause }, error: null };
    });
    const result = await readSettingComparisonPage(date);
    expect(result).toMatchObject({ kind: 'ready', rows: [
      { held: expect.stringContaining(text) }, { value: '無効' }, { value: '0' },
    ] });
    expect(JSON.stringify(result)).not.toContain('private details');
  });

  it('OFF means no database, session, or browser input reading', async () => {
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','false');
    await expect(readSettingComparisonPage(date)).resolves.toEqual({ kind:'hidden' });
    expect(mocks.auth).not.toHaveBeenCalled();
  });
  it('connects real stored resolver with fresh listed scope and exposes no UUIDs or revisions', async () => {
    const view = await readSettingComparisonPage(date);
    expect(view).toEqual({
      kind:'ready',date,rows:[{ key:'勤務予定のルール',axisLabel:'勤務先',value:'0',
        source:[{ layer:'法人共通',from:'2026-01-01',until:null }] }],
    });
    expect(JSON.stringify(view)).not.toContain('a2840000-');
    expect(mocks.rpc).toHaveBeenNthCalledWith(1,'list_attendance_v2_setting_comparison_selections',{ p_organization_id:organizationId });
    expect(mocks.rpc).toHaveBeenNthCalledWith(2,'read_attendance_v2_setting_comparison_value',{
      p_organization_id:organizationId,p_selection:choice.grantVersion,p_on_date:date,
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
    mocks.rpc.mockResolvedValueOnce({ data:Array.from({ length:13 },(_,i)=>({ ...choice,grantVersion:70+i })),error:null });
    await expect(readSettingComparisonPage(date)).resolves.toEqual({ kind:'held',date });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
  it('holds selections of the same item and axis whose targets cannot be distinguished without PII', async () => {
    mocks.rpc.mockResolvedValue({ data:[choice,{ ...choice,grantVersion:41 }],error:null });
    await expect(readSettingComparisonPage(date)).resolves.toEqual({ kind:'ready',date,rows:[
      { key:'勤務予定のルール',axisLabel:'勤務先',held:'複数の対象があります。この画面では区別できません。' },
    ] });
    expect(mocks.rpc).toHaveBeenCalledTimes(2);
  });
  it('suppresses prior data when a head version changes after the item was read', async () => {
    mocks.rpc.mockImplementation(async name=>native(name))
      .mockResolvedValueOnce(native('list_attendance_v2_setting_comparison_selections'))
      .mockResolvedValueOnce(native('read_attendance_v2_setting_comparison_value'))
      .mockResolvedValueOnce(native('read_attendance_v2_setting_comparison_head'))
      .mockResolvedValueOnce({ data:[{ ...choice,headVersion:20 }],error:null });
    await expect(readSettingComparisonPage(date)).resolves.toEqual({ kind:'held',date });
  });
  it('suppresses the page if permission is lost before returning', async () => {
    mocks.profile.mockResolvedValueOnce({ data:{ last_organization_id:organizationId },error:null })
      .mockResolvedValueOnce({ data:{ last_organization_id:null },error:null });
    await expect(readSettingComparisonPage(date)).resolves.toEqual({ kind:'hidden' });
  });
  it('does not disclose an item if both item reads agree but disagree with the listed head',async()=>{
    const wrongHead = { ...head,headVersion:97 };
    mocks.rpc.mockResolvedValueOnce(native('list_attendance_v2_setting_comparison_selections'))
      .mockResolvedValueOnce({ data:{ ...evidence,head:wrongHead,value:987 },error:null })
      .mockResolvedValueOnce(native('list_attendance_v2_setting_comparison_selections'));
    const result = await readSettingComparisonPage(date);
    expect(result).toMatchObject({ kind:'ready',rows:[{ held:'設定の対象または版が一致しません。再度読み込んでください。' }] });
    expect(JSON.stringify(result)).not.toContain('987');
  });
  it('hides a mixed mode-generation listing without reading any values',async()=>{
    mocks.rpc.mockResolvedValueOnce({ data:[choice,{ ...choice,modeVersion:34,grantVersion:23 }],error:null });
    await expect(readSettingComparisonPage(date)).resolves.toEqual({ kind:'hidden' });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
  it('reports a verified date with no applicable comparison value separately from a numeric zero',async()=>{
    mocks.rpc.mockResolvedValueOnce(native('list_attendance_v2_setting_comparison_selections'))
      .mockResolvedValueOnce({ data:{ head,state:'unset' },error:null })
      .mockResolvedValueOnce(native('read_attendance_v2_setting_comparison_head'));
    expect(await readSettingComparisonPage(date)).toMatchObject({
      kind:'ready',rows:[{ held:'この日に適用される比較値はありません。',noApplicableValue:true }],
    });
  });
  it('holds a version not visible in the authorized listing without presuming it has not been configured', async () => {
    mocks.rpc.mockResolvedValue({ data:[{ ...choice,headVersion:null,label:null }],error:null });
    await expect(readSettingComparisonPage(date)).resolves.toEqual({
      kind:'ready',date,rows:[{
        key:'比較設定',axisLabel:'勤務先',held:'この照会では比較に使える版を確認できません。',
      }],
    });
    expect(mocks.rpc.mock.calls.map(([name])=>name)).toEqual([
      'list_attendance_v2_setting_comparison_selections','list_attendance_v2_setting_comparison_selections',
    ]);
  });
  it('does not mark a priority conflict as no applicable comparison value', async () => {
    mocks.rpc.mockResolvedValueOnce(native('list_attendance_v2_setting_comparison_selections'))
      .mockResolvedValueOnce({ data:{ head,state:'priority-held' },error:null })
      .mockResolvedValueOnce(native('read_attendance_v2_setting_comparison_head'));
    await expect(readSettingComparisonPage(date)).resolves.toEqual({
      kind:'ready',date,rows:[{
        key:'勤務予定のルール',axisLabel:'勤務先',held:'グループの優先順位を確認してください。',
      }],
    });
  });
  it('withholds the whole page if the feature changes to OFF during the last authorized listing',async()=>{
    mocks.rpc.mockResolvedValueOnce(native('list_attendance_v2_setting_comparison_selections'))
      .mockResolvedValueOnce(native('read_attendance_v2_setting_comparison_value'))
      .mockResolvedValueOnce(native('read_attendance_v2_setting_comparison_head'))
      .mockImplementationOnce(async()=>{
        vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','false');
        return native('list_attendance_v2_setting_comparison_selections');
      });
    await expect(readSettingComparisonPage(date)).resolves.toEqual({ kind:'hidden' });
  });
  it('keeps free text from persisted sources out of all browser-bound values',async ()=>{
    mocks.rpc.mockResolvedValueOnce(native('list_attendance_v2_setting_comparison_selections'))
      .mockResolvedValueOnce({ data:{ head,state:'projection-held' },error:null })
      .mockResolvedValueOnce({ data:head,error:null });
    const out=await readSettingComparisonPage(date);
    expect(out).toMatchObject({ kind:'ready',rows:[{ held:'この設定値は表示対象外です。' }] });
    expect(JSON.stringify(out)).not.toContain('a2840000');
  });
});
