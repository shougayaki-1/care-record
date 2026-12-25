import { describe,expect,it,vi } from 'vitest';
import { readPendingReviewEntry,readPendingReviewRootEntry,readPendingReviewPage,readPendingReviewWorkbench } from './pendingReviewWeb';
const now=new Date('2026-07-01T00:00:00+09:00');
const w={actorId:'actor',organizationId:'org',sessionId:'session'};
const first='31100000-0000-4000-8000-000000000001';
const second='31100000-0000-4000-8000-000000000002';
const third='31100000-0000-4000-8000-000000000003';
const data={status:'ready',cases:[{caseId:first,workDate:'2026-06-28',workerLabel:'合成A',kind:'initial'},
  {caseId:second,workDate:'2026-06-30',workerLabel:'合成B',kind:'correction'}],nextCaseId:third};
const ports=()=>({
  permitted:vi.fn(()=>true),readWorkspace:vi.fn(async()=>w as typeof w|null),
  readEntry:vi.fn(async(org:string)=>{void org;return {status:'ready',month:'2026-06'} as unknown;}),
  readPage:vi.fn(async(org:string,m:string,d?:string,c?:string)=>{void org;void m;void d;void c;return data as unknown;}),
});
describe('pending review workbench',()=>{
  it('affords independently authorized prior-month entry with no current-date case read',async()=>{
    const p=ports();expect(await readPendingReviewEntry(p,now)).toBe('2026-06');
    expect(p.readEntry.mock.calls).toEqual([['org'],['org']]);
    expect(p.readPage).not.toHaveBeenCalled();
  });
  it('binds the root navigation month to the exact native reader workspace',async()=>{
    const p=ports();expect(await readPendingReviewRootEntry(p,now)).toEqual({month:'2026-06',workspace:w});
    const changed=ports();changed.readWorkspace.mockResolvedValueOnce(w).mockResolvedValueOnce({...w,sessionId:'other'});
    expect(await readPendingReviewRootEntry(changed,now)).toBeNull();
  });
  it('distinguishes exact initial and correction work with continuation',async()=>{
    const p=ports();expect(await readPendingReviewPage(p,{month:'2026-06'},now)).toEqual(data);
    expect(p.readPage.mock.calls).toEqual([['org','2026-06-01',undefined,undefined],['org','2026-06-01',undefined,undefined]]);
  });
  it('rejects OFF, wrong month/day, bad cursor and malformed/excess metadata',async()=>{
    for(const query of [{month:'2026-08'},{month:'2026-06',workDate:'2026-07-01'},{month:'2026-06',after:['bad']}]){
      const p=ports();expect(await readPendingReviewPage(p,query,now)).toBeNull();expect(p.readPage).not.toHaveBeenCalled();
    }
    const off=ports();off.permitted.mockReturnValue(false);expect(await readPendingReviewEntry(off,now)).toBeNull();expect(off.readWorkspace).not.toHaveBeenCalled();
    for(const response of [null,{...data,forbiddenCount:2},{...data,cases:[{...data.cases[0],kind:'approved'}]},
      {...data,cases:[{...data.cases[0],workDate:'2026-05-30'}]},{...data,cases:[data.cases[0],data.cases[0]]}]){
      const p=ports();p.readPage.mockResolvedValue(response);expect(await readPendingReviewPage(p,{month:'2026-06'},now)).toBeNull();
    }
  });
  it('keeps an empty authorized continuation and rejects repeat/stale authorization',async()=>{
    const empty=ports();empty.readPage.mockResolvedValue({...data,cases:[]});
    expect(await readPendingReviewPage(empty,{month:'2026-06'},now)).toEqual({...data,cases:[]});
    const loop=ports();expect(await readPendingReviewPage(loop,{month:'2026-06',after:third},now)).toBeNull();
    const revoked=ports();revoked.readPage.mockResolvedValueOnce(data).mockResolvedValueOnce(null);
    expect(await readPendingReviewPage(revoked,{month:'2026-06'},now)).toBeNull();
    const switched=ports();switched.readWorkspace.mockResolvedValueOnce(w).mockResolvedValueOnce({...w,sessionId:'other'});
    expect(await readPendingReviewPage(switched,{month:'2026-06'},now)).toBeNull();
  });
  it('reads an explicit month without depending on broad discovery',async()=>{
    const p=ports();p.readEntry.mockResolvedValue(null);
    expect(await readPendingReviewWorkbench(p,{month:'2026-06'},now)).toEqual({query:{month:'2026-06'},found:data,valid:true});
    expect(p.readEntry).not.toHaveBeenCalled();
    expect(p.readPage.mock.calls).toEqual([['org','2026-06-01',undefined,undefined],['org','2026-06-01',undefined,undefined]]);
  });
  it('continues an exactly narrowed day even when all-period discovery is held',async()=>{
    const p=ports();p.readEntry.mockResolvedValue(null);
    const page={...data,cases:[data.cases[0]],nextCaseId:third};p.readPage.mockResolvedValue(page);
    expect(await readPendingReviewWorkbench(p,{month:'2026-06',workDate:'2026-06-28',after:second},now)).toEqual({
      query:{month:'2026-06',workDate:'2026-06-28',after:second},found:page,valid:true,
    });
    expect(p.readEntry).not.toHaveBeenCalled();
    expect(p.readPage.mock.calls).toEqual([['org','2026-06-01','2026-06-28',second],['org','2026-06-01','2026-06-28',second]]);
  });
  it('keeps only a neutral retry for a denied exact page with authorized discovery; no discovery is denied',async()=>{
    const p=ports();p.readPage.mockResolvedValue(null);
    expect(await readPendingReviewWorkbench(p,{month:'2026-06',workDate:'2026-06-01'},now)).toEqual({
      query:{month:'2026-06',workDate:'2026-06-01'},found:null,valid:true,
    });
    expect(p.readPage).toHaveBeenCalledTimes(2);expect(p.readEntry).toHaveBeenCalledTimes(2);
    p.readEntry.mockResolvedValue(null);
    expect(await readPendingReviewWorkbench(p,{month:'2026-06',workDate:'2026-06-01'},now)).toBeNull();
  });
  it('does not probe an invalid explicit date, cursor, or OFF request',async()=>{
    for(const query of [{month:'2026-06',workDate:'2026-05-29'},{month:['2026-06']},{month:'2026-06',after:[first]}]){
      const p=ports();expect(await readPendingReviewWorkbench(p,query,now)).toEqual({query:{month:'2026-06'},found:null,valid:false});
      expect(p.readPage).not.toHaveBeenCalled();
    }
    const off=ports();off.permitted.mockReturnValue(false);expect(await readPendingReviewWorkbench(off,{month:'2026-06'},now)).toBeNull();
    expect(off.readEntry).not.toHaveBeenCalled();expect(off.readPage).not.toHaveBeenCalled();expect(off.readWorkspace).not.toHaveBeenCalled();
  });
  it.each(['actorId','organizationId','sessionId'] as const)('never exposes an explicit result after %s changes mid-read',async key=>{
    const p=ports();p.readWorkspace.mockResolvedValueOnce(w).mockResolvedValueOnce({...w,[key]:'changed'}).mockResolvedValue(w);
    expect(await readPendingReviewWorkbench(p,{month:'2026-06'},now)).toBeNull();
    expect(p.readPage).toHaveBeenCalledTimes(1);expect(p.readEntry).not.toHaveBeenCalled();
  });
  it('rejects a revoked or changed exact page, including a valid first read with later discovery fallback',async()=>{
    const p=ports();p.readPage.mockResolvedValueOnce(data).mockResolvedValueOnce(null);
    expect(await readPendingReviewWorkbench(p,{month:'2026-06'},now)).toBeNull();
    const changed=ports();changed.readPage.mockResolvedValueOnce(data).mockResolvedValueOnce({...data,cases:[data.cases[1]]});
    expect(await readPendingReviewWorkbench(changed,{month:'2026-06'},now)).toBeNull();
    const off=ports();off.readPage.mockImplementationOnce(async()=>{off.permitted.mockReturnValue(false);return data;});
    expect(await readPendingReviewWorkbench(off,{month:'2026-06'},now)).toBeNull();expect(off.readEntry).not.toHaveBeenCalled();
  });
  it('pins the default month and page to one actor/session across both probes',async()=>{
    const p=ports();
    expect(await readPendingReviewWorkbench(p,{},now)).toEqual({query:{month:'2026-06'},found:data,valid:true});
    const switched=ports();
    switched.readWorkspace.mockResolvedValueOnce(w).mockResolvedValueOnce({...w,organizationId:'other'});
    expect(await readPendingReviewWorkbench(switched,{},now)).toBeNull();
    expect(switched.readPage).not.toHaveBeenCalled();
    const changed=ports();
    changed.readEntry.mockResolvedValueOnce({status:'ready',month:'2026-06'}).mockResolvedValueOnce({status:'ready',month:'2026-05'});
    expect(await readPendingReviewWorkbench(changed,{},now)).toBeNull();
  });
  it.each(['actorId','organizationId','sessionId'] as const)('rejects a root month if %s changes while legacy reads finish',async key=>{
    const p=ports();let finish:()=>void=()=>{};const legacy=new Promise<void>(resolve=>{finish=resolve;});
    const result=readPendingReviewEntry(p,now,legacy);
    await vi.waitFor(()=>expect(p.readEntry).toHaveBeenCalledTimes(1));
    expect(p.readWorkspace).toHaveBeenCalledTimes(1);
    p.readWorkspace.mockResolvedValue({...w,[key]:'other'});finish();
    expect(await result).toBeNull();
  });
  it('keeps a stable root admission without extra native probes and drops it on late OFF',async()=>{
    const p=ports();let finish:()=>void=()=>{};let legacy=new Promise<void>(resolve=>{finish=resolve;});
    let result=readPendingReviewEntry(p,now,legacy);
    await vi.waitFor(()=>expect(p.readEntry).toHaveBeenCalledTimes(1));
    finish();expect(await result).toBe('2026-06');expect(p.readEntry).toHaveBeenCalledTimes(2);expect(p.readWorkspace).toHaveBeenCalledTimes(3);
    const off=ports();legacy=new Promise<void>(resolve=>{finish=resolve;});
    result=readPendingReviewEntry(off,now,legacy);
    await vi.waitFor(()=>expect(off.readEntry).toHaveBeenCalledTimes(1));
    off.permitted.mockReturnValue(false);finish();expect(await result).toBeNull();
  });
  it.each([null,{status:'ready',month:'2026-05'}])('rechecks same-scope native admission after the root barrier: %s',async(next)=>{
    const p=ports();let finish:()=>void=()=>{};const legacy=new Promise<void>(resolve=>{finish=resolve;});
    const result=readPendingReviewEntry(p,now,legacy);
    await vi.waitFor(()=>expect(p.readEntry).toHaveBeenCalledTimes(1));
    p.readEntry.mockResolvedValue(next);finish();
    expect(await result).toBeNull();expect(p.readEntry).toHaveBeenCalledTimes(2);
  });
  it('keeps the root receipt bound to the same actor/session and re-reads after other root domains',async()=>{
    const p=ports();let finish:()=>void=()=>{};const barrier=new Promise<void>(resolve=>{finish=resolve;});
    const result=readPendingReviewRootEntry(p,now,barrier);
    await vi.waitFor(()=>expect(p.readEntry).toHaveBeenCalledTimes(1));
    p.readEntry.mockResolvedValue(null);finish();expect(await result).toBeNull();
    const current=ports();expect(await readPendingReviewRootEntry(current,now,Promise.resolve())).toEqual({month:'2026-06',workspace:w});
  });
});
