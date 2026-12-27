import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Workbench from './page';
import DailyReview from '../page';

const f = vi.hoisted(() => ({ auth: vi.fn(), client: vi.fn(), from: vi.fn(), select: vi.fn(), eq: vi.fn(), profile: vi.fn(), rpc: vi.fn(), notFound: vi.fn((): never => { throw Error('not found'); }) }));
vi.mock('next/navigation', () => ({ notFound: f.notFound }));
vi.mock('@/utils/supabase/auth', () => ({ getAuthedUser: f.auth, createSessionClient: f.client }));
const organizationId = 'f0000001-0000-4000-8000-000000000001';
const actorId = 'f0000001-0000-4000-8000-000000000002';
const sessionId = 'f0000001-0000-4000-8000-000000000003';
const workDate = '2026-06-28';
const month = '2026-06';
const path = '/app/attendance-v2/initial-reviews/workbench';
const native = 'list_attendance_v2_pending_review_work_page';
const entry = 'read_attendance_v2_pending_review_entry';
const caseId = (n:number) => `31100000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const row = (n:number) => ({caseId:caseId(n),workDate,workerLabel:`合成 ${n}`,kind:n%2===0?'initial':'correction'});
const props = (search: Record<string,string|string[]|undefined>) => ({searchParams:Promise.resolve(search)});
beforeEach(() => {
  vi.resetAllMocks();vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','true');
  f.notFound.mockImplementation(()=>{throw Error('not found');});
  f.auth.mockResolvedValue({id:actorId,sessionId});
  f.client.mockResolvedValue({from:f.from,rpc:f.rpc});
  f.from.mockReturnValue({select:f.select});f.select.mockReturnValue({eq:f.eq});f.eq.mockReturnValue({maybeSingle:f.profile});
  f.profile.mockResolvedValue({data:{last_organization_id:organizationId},error:null});
});
afterEach(()=>vi.unstubAllEnvs());
describe('actual scoped pending workbench with production native adapter',()=>{
  it('an exact-day list and continuation reach only the bounded page RPC, including the 21st case',async()=>{
    const first={status:'ready',cases:Array.from({length:20},(_,i)=>row(i+1)),nextCaseId:caseId(20)};
    const next={status:'ready',cases:[row(21)],nextCaseId:null};
    f.rpc.mockImplementation(async(name:string,params:Record<string,unknown>)=>({data:name===native?(params.p_after_case_id?next:first):null,error:null}));
    const firstHtml=renderToStaticMarkup(await Workbench(props({month,workDate})));
    expect(firstHtml).toContain('続きの担当案件を確認');
    expect(firstHtml).toContain(`after=${caseId(20)}`);expect(firstHtml).not.toContain(caseId(21));
    const nextHtml=renderToStaticMarkup(await Workbench(props({month,workDate,after:caseId(20)})));
    expect(nextHtml).toContain(`/initial-reviews/${caseId(21)}/revision?returnMonth=${month}&amp;returnDay=${workDate}&amp;returnAfter=${caseId(20)}`);
    expect(nextHtml).not.toContain('続きの担当案件を確認');
    const args={p_organization_id:organizationId,p_period_start:`${month}-01`,p_work_date:workDate};
    expect(f.rpc.mock.calls).toEqual([[native,args],[native,args],[native,{...args,p_after_case_id:caseId(20)}],[native,{...args,p_after_case_id:caseId(20)}]]);
    expect(firstHtml+nextHtml).not.toContain(sessionId);expect(firstHtml+nextHtml).not.toContain(actorId);
  });
  it.each(['initial', 'correction'])('filters only the admitted page by %s and preserves the original continuation', async kind => {
    const after = caseId(1);
    const found = { status: 'ready', cases: [row(2), row(3), row(4)], nextCaseId: caseId(4) };
    f.rpc.mockResolvedValue({ data: found, error: null });
    const html = renderToStaticMarkup(await Workbench(props({ month, workDate, after, kind, returnTo: 'https://example.invalid' })));
    const args = { p_organization_id: organizationId, p_period_start: month + '-01', p_work_date: workDate, p_after_case_id: after };
    expect(f.rpc.mock.calls).toEqual([[native, args], [native, args]]);
    expect(html).toContain('このページの表示：' + (kind === 'initial' ? '初回提出' : '訂正'));
    expect(html).toContain('すべて（3件）');
    expect(html).toContain('初回提出（2件）');
    expect(html).toContain('訂正（1件）');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('name="kind" value="' + kind + '"');
    expect(html).not.toContain('name="after"');
    expect(html).not.toContain('example.invalid');
    const base = path + '?month=' + month + '&amp;workDate=' + workDate;
    expect(html).toContain('href="' + base + '&amp;after=' + after + '"');
    expect(html).toContain('href="' + base + '&amp;kind=' + kind + '"');
    expect(html).toContain('href="' + base + '&amp;after=' + caseId(4) + '&amp;kind=' + kind + '"');
    for (const item of found.cases) {
      const detail = '/initial-reviews/' + item.caseId + (item.kind === 'initial' ? '' : '/revision');
      if (item.kind === kind) {
        expect(html).toContain(item.workerLabel);
        expect(html).toContain(detail + '?returnMonth=' + month + '&amp;returnDay=' + workDate
          + '&amp;returnAfter=' + after + '&amp;returnKind=' + kind);
      } else {
        expect(html).not.toContain(item.workerLabel);
        expect(html).not.toContain(detail);
      }
    }
  });

  it('distinguishes zero matches on this page from an empty month and preserves the next page', async () => {
    f.rpc.mockResolvedValue({ data: { status: 'ready', cases: [row(2)], nextCaseId: caseId(2) }, error: null });
    const html = renderToStaticMarkup(await Workbench(props({ month, kind: 'correction' })));
    expect(html).toContain('このページには訂正の審査待ち案件がありません。続きのページを確認できます。');
    expect(html).toContain('href="' + path + '?month=' + month + '&amp;after=' + caseId(2) + '&amp;kind=correction"');
    expect(html).toContain('訂正（0件）');
    expect(html).not.toContain('合成 2');
    expect(f.rpc).toHaveBeenCalledTimes(2);
  });

  it('rejects unknown and repeated kinds before making a read', async () => {
    for (const kind of ['https://example.invalid', '', ['initial', 'correction']]) {
      await expect(Workbench(props({ month, kind }))).rejects.toThrow('not found');
    }
    expect(f.rpc).not.toHaveBeenCalled();
  });

  it('preserves a neutral narrowing retry only with real broad admission',async()=>{
    f.rpc.mockImplementation(async(name:string)=>({data:name===entry?{status:'ready',month}:null,error:null}));
    const html=renderToStaticMarkup(await Workbench(props({month,workDate})));
    expect(html).toContain('担当案件を確認できません。');
    expect(html).not.toContain('このページの案件種別');
    expect(html).not.toContain('（0件）');
    expect(html).not.toContain('審査待ち案件がありません。');
    expect(f.rpc.mock.calls.map(([name])=>name)).toEqual([native,entry,native,entry]);
    f.rpc.mockResolvedValue({data:null,error:null});
    await expect(Workbench(props({month,workDate}))).rejects.toThrow('not found');
  });
  it('does not escape exact-page rechecking via a replacement session or global OFF',async()=>{
    f.rpc.mockResolvedValue({data:{status:'ready',cases:[row(1)],nextCaseId:null},error:null});
    f.auth.mockResolvedValueOnce({id:actorId,sessionId}).mockResolvedValueOnce({id:actorId,sessionId:caseId(99)}).mockResolvedValue({id:actorId,sessionId});
    await expect(Workbench(props({month,workDate}))).rejects.toThrow('not found');
    expect(f.rpc).toHaveBeenCalledTimes(1);
    f.rpc.mockClear();f.auth.mockClear();vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','false');
    await expect(Workbench(props({month,workDate}))).rejects.toThrow('not found');
    expect(f.rpc).not.toHaveBeenCalled();expect(f.auth).not.toHaveBeenCalled();
  });
  it.each([{status:'held'},{status:'ready',cases:[]}])('offers exact-date continuation from a previously authorized daily review, %j',async daily=>{
    f.rpc.mockResolvedValue({data:daily,error:null});
    const html=renderToStaticMarkup(await DailyReview(props({workDate})));
    expect(html).toContain(`${path}?month=${month}&amp;workDate=${workDate}`);
    expect(html).toContain('この日の審査待ち・訂正を確認');
    expect(f.rpc.mock.calls).toEqual([['list_attendance_v2_manual_review_queue',{p_organization_id:organizationId,p_work_date:workDate}]]);
  });
  it('has no daily workbench link before an explicit day; denied daily read is notFound',async()=>{
    f.rpc.mockResolvedValue({data:{status:'ready',cases:[]},error:null});
    expect(renderToStaticMarkup(await DailyReview(props({})))).not.toContain('この日の審査待ち・訂正を確認');
    f.rpc.mockResolvedValue({data:{status:'denied'},error:null});
    await expect(DailyReview(props({workDate}))).rejects.toThrow('not found');
  });
});
