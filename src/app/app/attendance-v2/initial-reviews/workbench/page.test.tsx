import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest';
import Page from './page';
import * as real from './pendingReviewWeb';
const m=vi.hoisted(()=>({workbench:vi.fn(),notFound:vi.fn(()=>{throw new Error('not found');})}));
vi.mock('next/navigation',()=>({notFound:m.notFound}));
vi.mock('./pendingReviewPorts',()=>({pendingReviewPorts:{}}));
vi.mock('./pendingReviewWeb',async importOriginal=>{
  const original=await importOriginal<typeof real>();
  return {...original,readPendingReviewWorkbench:m.workbench};
});
const a='31100000-0000-4000-8000-000000000001',b='31100000-0000-4000-8000-000000000002';
const page=(month?:string)=>Page({searchParams:Promise.resolve({month})});
beforeEach(()=>{
  vi.resetAllMocks();vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','true');
  m.notFound.mockImplementation(()=>{throw new Error('not found');});
  m.workbench.mockResolvedValue(null);
});
afterEach(()=>vi.unstubAllEnvs());
describe('pending review actual route',()=>{
  it('blocks OFF and denied direct entry without candidate read',async()=>{
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','false');await expect(page()).rejects.toThrow('not found');
    expect(m.workbench).not.toHaveBeenCalled();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','true');m.workbench.mockResolvedValue(null);
    await expect(page()).rejects.toThrow('not found');
  });
  it('links only individually returned initial and correction destinations',async()=>{
    m.workbench.mockResolvedValue({query:{month:'2026-06'},valid:true,found:{status:'ready',cases:[
      {caseId:a,workDate:'2026-06-28',workerLabel:'合成A',kind:'initial'},
      {caseId:b,workDate:'2026-06-30',workerLabel:'合成B',kind:'correction'}],nextCaseId:null}});
    const html=renderToStaticMarkup(await page());
    expect(html).toContain('href="/app/attendance-v2/initial-reviews/'+a+'?returnMonth=2026-06"');
    expect(html).toContain('href="/app/attendance-v2/initial-reviews/'+b+'/revision?returnMonth=2026-06"');
    expect(html).toContain('訂正の審査待ち');
    expect(m.workbench.mock.calls[0][1]).toMatchObject({month:undefined});
  });
  it('keeps continuation from empty authorized page without implying approval',async()=>{
    m.workbench.mockResolvedValue({query:{month:'2026-06'},valid:true,found:{status:'ready',cases:[],nextCaseId:a}});
    const html=renderToStaticMarkup(await page());
    expect(html).toContain('続きの担当案件を確認');
    expect(html).toContain('after='+a);
  });
});
