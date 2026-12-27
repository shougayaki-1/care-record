// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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

afterEach(cleanup);
it('keeps day and month together, hides previous actions and resets pagination on search', async () => {
  const query = { month: '2026-06', workDate: '2026-06-28', after: b };
  m.workbench.mockResolvedValue({query, valid:true, found:{status:'ready', cases:[
    {caseId:a,workDate:query.workDate,workerLabel:'合成A',kind:'correction'}],nextCaseId:a}});
  render(await Page({searchParams:Promise.resolve({...query,kind:'correction'})}));
  const month = screen.getByLabelText(/対象月（日本時間）/) as HTMLInputElement;
  const day = screen.getByLabelText(/勤務日で絞り込む/) as HTMLInputElement;
  const form = month.form!;
  expect(screen.getByText('訂正申請を確認')).toBeTruthy();
  fireEvent.change(month, {target:{value:'2026-05'}});
  expect(day.value).toBe('');
  expect(screen.getByRole('status').textContent).toContain('勤務日の絞り込みなし');
  for (const label of ['訂正申請を確認','続きの担当案件を確認','最初のページへ','日別の提出履歴を確認']) {
    expect(screen.queryByText(label)).toBeNull();
  }
  fireEvent.change(day, {target:{value:'2026-04-30'}});
  expect(month.value).toBe('2026-04');
  expect(Object.fromEntries(new FormData(form))).toEqual({month:'2026-04',workDate:'2026-04-30',kind:'correction'});
  fireEvent.change(day, {target:{value:query.workDate}});
  expect(screen.getByText('訂正申請を確認')).toBeTruthy();
  expect(screen.getByText('続きの担当案件を確認')).toBeTruthy();
  expect(m.workbench).toHaveBeenCalledTimes(1);
});

it('offers monthly confirmation on the same continuation only for visible initial submissions', async () => {
  const query = { month: '2026-06', after: b };
  m.workbench.mockResolvedValue({ query, valid: true, found: { status: 'ready', cases: [
    { caseId: a, workDate: '2026-06-28', workerLabel: '合成A', kind: 'initial' },
  ], nextCaseId: null } });
  const view = render(await Page({ searchParams: Promise.resolve({ ...query, kind: 'initial' }) }));
  const label = 'このページの初回提出をまとめて確認';
  expect(screen.getByRole('link', { name: label }).getAttribute('href'))
    .toBe(real.pendingReviewPath + '/approval?month=2026-06&after=' + b + '&kind=initial');
  view.rerender(await Page({ searchParams: Promise.resolve({ ...query, kind: 'correction' }) }));
  expect(screen.queryByRole('link', { name: label })).toBeNull();
  view.unmount();
});
