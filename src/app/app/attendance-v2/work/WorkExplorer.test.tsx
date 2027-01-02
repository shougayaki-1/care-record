// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ConfirmProvider } from '@/components/ui/ConfirmProvider';
import { destinations } from '@/features/attendance/navigation';
import { workPage, type InternalReview, type WorkDay, type WorkPeriod, type WorkQuery, type WorkStaff } from '@/features/attendance/work/contract';
import { sourceReturnHref } from '@/features/attendance/work/sourceLocation';
import { WorkExplorer } from './WorkExplorer';
import { EMPTY_PERMISSIONS, FULL_PERMISSIONS } from '@/utils/permissions';

const mock = vi.hoisted(() => ({
  org: 'org', payroll: false, owner: false, staffs: false, read: vi.fn(), save: vi.fn(), receipts: vi.fn(),
}));
vi.mock('@/context/WorkspaceContext', () => ({
  useWorkspace: () => ({ currentOrg: { id: mock.org, effectivePermissions: mock.staffs ? FULL_PERMISSIONS : EMPTY_PERMISSIONS }, userId: 'actor', loading: false }),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => window.location.pathname, useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/features/attendance/AttendanceNavigation', () => ({
  useAttendancePermission: () => ({ attendance: true, payroll_read: mock.payroll, owner: mock.owner, enabled: true }),
}));
vi.mock('@/app/actions/attendanceWork', () => ({ readWork: mock.read, saveWork: mock.save, findWorkReceipts: mock.receipts }));

const id = (n:number) => '28800000-0000-4000-8000-'+String(n).padStart(12,'0');
const pin = 'a'.repeat(64);
const date = '2027-01-07';
const period = '?start=2027-01-01&end=2027-02-01';
const range = { start: '2027-01-01', end: '2027-02-01' };
const show = (search=period) => window.history.replaceState(null, '', destinations.work+search);
const button = (name:string|RegExp) => screen.getByRole('button',{name});
const view = () => <ConfirmProvider><WorkExplorer employee={false}/></ConfirmProvider>;
const review:InternalReview = {
  id:id(3),staffId:id(1),name:'職員 甲',pin,status:'pending',hours:1,
  startAt:date+'T00:00:00Z',endAt:date+'T01:00:00Z',review:true,resubmit:false,history:[],
};
const source:WorkDay['sources'][number] = {
  kind:'internal',state:'pending',start:32400,end:36000,origin:date,continued:false,continues:false,
  revision:'1',breaks:0,recordId:review.id,clientId:null,claim:null,
};
const days = Array.from({length:31},(_,i):WorkDay=>({
  workDate:'2027-01-'+String(i+1).padStart(2,'0'),pin,plannedSeconds:i===6?7200:0,
  status:i===6?'held':'ready',reason:i===6?'pending':null,workedSeconds:i===6?3600:i===4?7200:0,
  nonwork:i!==6 && i!==4,history:[],lots:[],pending:[],intervals:[],plans:i===6?[[32400,39600]]:[],
  sources:i===6?[source,{...source,kind:'visit',start:36000,end:39600,state:'approved',recordId:id(5),clientId:id(6)}]:[],
}));
const staff:WorkStaff = {
  id:id(1),name:review.name,group:'訪問',manage:true,mine:false,review:true,from:null,until:null,
  days,limits:[],period:null,punch:null,
};
const other = {...staff,id:id(2),name:'職員 乙',days:days.filter(d=>d.workDate!==date)};
function result(staff:WorkStaff[],reviews:InternalReview[]=[review]) {
  return {ok:true,data:{staff,reviews,count:staff.length,enabled:true,manualApproval:true,canConfigure:false,groups:[]}};
}

beforeEach(()=>{
  vi.resetAllMocks();
  mock.org = 'org';
  mock.payroll = false;
  mock.owner = false;
  mock.staffs = false;
  mock.read.mockImplementation(async (_org:string,q:WorkQuery) => result(q.selected || q.filter ? [staff] : [staff,other]));
  vi.useFakeTimers({toFake:['Date']});
  vi.setSystemTime(new Date('2027-01-31T04:00:00Z'));
  show();
});
afterEach(()=>{cleanup();vi.useRealTimers();window.history.replaceState(null,'','/');});

it.each(['authorized','different','duplicate','no-permission'])('職員詳細からの戻りリンクは現行認可と同一職員・正しい表示月に限定する: %s',async scenario=>{
  mock.staffs=scenario!=='no-permission';
  const origin=scenario==='different'?other.id:staff.id;
  show(period+'&workMode=actuals&staff='+staff.id+'&from=staff&originStaff='+origin+'&originMonth=2026-12'+(scenario==='duplicate'?'&originMonth=2027-01':''));
  render(view());
  await screen.findByRole('heading',{level:1,name:/職員 甲/});
  const link=screen.queryByRole('link',{name:'職員情報に戻る'}) as HTMLAnchorElement|null;
  if (scenario==='authorized') {
    expect(link?.pathname).toBe('/app/staff');
    expect(Object.fromEntries(new URL(link!.href).searchParams)).toEqual({staff:staff.id,pane:'basic',month:'2026-12'});
    expect(mock.read).toHaveBeenCalledOnce();
  } else expect(link).toBeNull();
  expect(mock.save).not.toHaveBeenCalled();
});

it('勤務実績一覧で承認待ちを探し、選択職員の暦と日別原本を追加読取なしで切り替えて同じ職員に戻る',async()=>{
  show(period+'&workMode=actuals');
  render(view());
  await screen.findByRole('button',{name:staff.name});
  expect(mock.read).toHaveBeenCalledExactlyOnceWith('org',{...range,employee:false,selected:'',group:'',page:0,filter:''});
  expect(button(other.name).closest('tr')?.textContent).toContain('勤務情報の一部が未取得');

  fireEvent.change(screen.getByLabelText('状態（このページ）'),{target:{value:'pending'}});
  expect(screen.queryByRole('button',{name:other.name})).toBeNull();
  expect(screen.getByText('2時間（一部）')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('職員名'),{target:{value:'職員 甲'}});
  fireEvent.click(button('絞り込む'));
  const open = await screen.findByRole('button',{name:staff.name});
  expect(mock.read).toHaveBeenCalledTimes(2);
  expect(mock.read.mock.lastCall?.[1].filter).toBe(staff.name);
  expect(decodeURIComponent(window.location.href)).not.toContain('職員');
  fireEvent.click(open);
  await screen.findByRole('heading',{level:1,name:/職員 甲/});
  expect(mock.read.mock.lastCall?.[1].selected).toBe(id(1));
  const target = () => button('勤務日 '+date+' 承認待ち');
  fireEvent.click(target());
  const detail = await screen.findByRole('region',{name:/01\/07.*内訳/});
  expect(detail.textContent).toContain('勤務予定');
  expect(within(detail).getByTestId('day-worked').textContent).toMatch(/反映済み\s+1時間/);
  const links = within(detail).getAllByRole('link',{name:'原本を開く'}) as HTMLAnchorElement[];
  expect(links).toHaveLength(2);
  expect(links[0].hash).toBe('#internal-'+review.id);
  expect(links[1].pathname).toBe('/app/record/'+id(6));
  expect(new URL(links[1].href).searchParams.get('reportId')).toBe(id(5));
  for (const link of links) {
    const back = new URL(sourceReturnHref(new URL(link.href).searchParams)!,window.location.origin);
    expect(back.pathname).toBe(destinations.work);
    expect(Object.fromEntries(back.searchParams)).toMatchObject({...range,staff:id(1),day:date,workStatus:'pending'});
    expect(back.searchParams.has('filter')).toBe(false);
  }
  fireEvent.keyDown(detail,{key:'Escape'});
  expect(document.activeElement).toBe(target());
  fireEvent.click(button('一覧'));
  expect(target().getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(target());
  expect(mock.read).toHaveBeenCalledTimes(3);
  expect(mock.save).not.toHaveBeenCalled();
  fireEvent.click(button('職員一覧へ戻る'));
  const restored = await screen.findByRole('button',{name:staff.name});
  expect(document.activeElement).toBe(restored);
  expect(screen.getByDisplayValue(staff.name)).toBeTruthy();
  expect((screen.getByLabelText('状態（このページ）') as HTMLSelectElement).value).toBe('pending');
  expect(mock.read).toHaveBeenCalledTimes(3);
});

it('一覧で原本の承認状態を判別できない職員を残し、確かな承認待ちの日数だけを示す',async()=>{
  show('?start='+date+'&end=2027-01-08&day='+date+'&workStatus=pending');
  const hold = (reason:string,pending:string[]=[]) => ({workDate:date,pin,status:'held',reason,workedSeconds:3600,pending});
  // read_attendance_work omits sources until a staff member is opened.
  const checks = ['interrupted_break','source_conflict','claim_conflict','correction_changed'].map((reason,i)=>({
    ...staff,id:id(i+1),name:'確認職員 '+i,days:[hold(reason)],
  }));
  const roster = workPage.parse({...result([]).data,count:6,staff:[
    ...checks,{...other,id:id(7),days:[hold('interrupted_break',[id(9)])]},
    {...staff,id:id(8),days:[hold('unconfirmed')]},
  ]});
  const visit = {...source,kind:'visit' as const,recordId:id(5),clientId:id(6)};
  const day:WorkDay = {...days[6],reason:'interrupted_break',interruptedBreaks:[[34200,36000]],sources:[
    {...source,state:'approved',breaks:1800},
    {...visit,state:'approved',start:34200,recordId:id(10)},
    {...visit,start:36000,end:39600},
  ]};
  mock.read.mockResolvedValueOnce(result(roster.staff,[]))
    .mockResolvedValueOnce(result([{...staff,name:checks[0].name,days:[day]}],[]));
  render(view());
  await screen.findByRole('button',{name:other.name});
  for (const person of checks) {
    const row = button(person.name).closest('tr');
    expect(row?.textContent).toContain('原本の承認状況は日別で確認');
    expect(row?.textContent).not.toContain('うち承認待ち');
  }
  expect(button(other.name).closest('tr')?.textContent).toContain('うち承認待ち 1日');
  expect(button(other.name).closest('tr')?.textContent).not.toContain('原本の承認状況は日別で確認');
  expect(screen.queryByRole('button',{name:staff.name})).toBeNull();
  expect(mock.read).toHaveBeenCalledOnce();
  fireEvent.click(button(checks[0].name));
  const detail = await screen.findByRole('region',{name:/01\/07.*内訳/});
  expect(detail.textContent).toContain('内勤の休憩と別の勤務が重なっています');
  expect(detail.textContent).toMatch(/提供記録\s+10:00〜11:00\s+承認待ち/);
  expect(button('勤務日 '+date+' 要確認').textContent).toContain('承認待ち');
  expect(mock.read).toHaveBeenCalledTimes(2);
});

it('期間省略の旧URLから職員を切り替えても、一覧の対象月と日付を保って最後の職員に戻る',async()=>{
  vi.setSystemTime(new Date('2027-02-03T03:00:00Z'));
  show('?day='+date);
  const second = {...other,days};
  mock.read.mockImplementation(async (_org:string,q:WorkQuery)=>
    result([staff,second].filter(s=>!q.selected || s.id===q.selected)));
  render(view());
  fireEvent.click(await screen.findByRole('button',{name:staff.name}));
  await screen.findByRole('heading',{level:1,name:/職員 甲/});
  fireEvent.click(document.querySelector('[data-work-staff="'+other.id+'"]')!);
  await screen.findByRole('heading',{level:1,name:/職員 乙/});
  fireEvent.click(button('職員一覧へ戻る'));
  const row = await screen.findByRole('button',{name:other.name});
  expect(document.activeElement).toBe(row);
  expect(window.location.search).toBe('?day='+date);
  expect(screen.getByRole('columnheader',{name:/01\/07/})).toBeTruthy();
  expect(mock.read).toHaveBeenCalledTimes(3);
  for (const [,q] of mock.read.mock.calls) expect(q).toMatchObject(range);
});

it('期間の入力中に月を切り替えると、日付を更新して直前のボタンや月入力にフォーカスを保つ',async()=>{
  show(period+'&staff='+staff.id);
  render(view());
  await screen.findByRole('heading',{level:1,name:/職員 甲/});
  const start = screen.getByLabelText('期間開始') as HTMLInputElement;
  const last = screen.getByLabelText('期間終了（当日を含む）') as HTMLInputElement;
  const month = screen.getByLabelText('対象月') as HTMLInputElement;
  fireEvent.change(start,{target:{value:date}});
  for (const [name,value,end] of [['翌月','2027-02','28'],['前月','2027-01','31'],['対象月','2027-04','30']]) {
    const target = name==='対象月' ? month : button(name);
    act(()=>target.focus());
    if (target===month) fireEvent.change(month,{target:{value}});
    else fireEvent.click(target);
    await waitFor(()=>expect(mock.read.mock.lastCall?.[1].start).toBe(value+'-01'));
    await screen.findByRole('heading',{level:1,name:/職員 甲/});
    expect(document.activeElement).toBe(target);
    expect(month.value).toBe(value);
    expect(start.value).toBe(value+'-01');
    expect(last.value).toBe(value+'-'+end);
  }
});

it('原本権限のない勤務日は種別・時刻・状態だけを残し、事業所の変更で旧職員を消す',async()=>{
  show(period+'&staff='+staff.id+'&day='+date);
  mock.read.mockResolvedValueOnce(result([{...staff,review:false,days:days.map(d=>({
    ...d,sources:d.sources.map(s=>({...s,recordId:null,clientId:null})),
  }))}],[])).mockResolvedValueOnce(result([other],[{...review,staffId:other.id,name:other.name}]));
  const page = render(view());
  const detail = await screen.findByRole('region',{name:/01\/07.*内訳/});
  expect(detail.textContent).toMatch(/内勤.+09:00〜10:00.+承認待ち/);
  expect(within(detail).queryByRole('link',{name:'原本を開く'})).toBeNull();
  expect(screen.queryByRole('button',{name:'内勤を承認'})).toBeNull();
  mock.org = 'another';
  page.rerender(view());
  expect(screen.queryByText(/職員 甲/)).toBeNull();
  await screen.findByText('対象の職員が見つかりません。');
  expect(screen.queryByText(/職員 乙/)).toBeNull();
  expect(screen.queryByRole('region')).toBeNull();
});

it.each(['bad',id(1)+'&staff='+id(2),id(1)+'&payrollRow='+id(2)+'///&payrollMonth=2027-01'])(
  '不正・重複・給与対象と不一致の職員指定 %s で一覧を代わりに取得しない',async target=>{
    show(period+'&staff='+target);
    render(view());
    expect(await screen.findByText('期間または条件を確認してください。')).toBeTruthy();
    expect(mock.read).not.toHaveBeenCalled();
  },
);

it('給与の選択条件を権限がある時だけ戻り先に保持し、勤務一覧へ戻る時は消す',async()=>{
  const row = [staff.id,id(8),range.start,range.end].join('/');
  show(period+'&staff='+staff.id+'&day='+date+'&payrollMonth=2027-01&payrollRow='+row+'&payrollStatus=held');
  const page = render(view());
  await screen.findByRole('heading',{level:1,name:/職員 甲/});
  expect(screen.queryByRole('link',{name:'給与管理へ戻る'})).toBeNull();
  expect(screen.queryByRole('link',{name:'所属・在籍期間を確認'})).toBeNull();
  mock.payroll = true;
  mock.owner = true;
  page.rerender(view());
  const back = new URL((screen.getByRole('link',{name:'給与管理へ戻る'}) as HTMLAnchorElement).href);
  expect(back.searchParams.get('payrollRow')).toBe(row);
  expect(back.searchParams.get('payrollStatus')).toBe('held');
  const settings = new URL((screen.getByRole('link',{name:'所属・在籍期間を確認'}) as HTMLAnchorElement).href);
  expect(settings.searchParams.get('staff')).toBe(staff.id);
  fireEvent.click(button('職員一覧へ戻る'));
  expect(new URLSearchParams(window.location.search)).toEqual(new URLSearchParams(period+'&day='+date+'&workMode=closing'));
  expect(screen.getByRole('tab',{name:'期間締め'}).getAttribute('aria-selected')).toBe('true');
});

it('内勤原本を一度だけ承認し、読戻した実働で締めを可能にする',async()=>{
  vi.setSystemTime(new Date('2027-02-03T03:00:00Z'));
  show(period+'&staff='+staff.id+'&day='+date);
  const totals = {officeOnly:false,overtimeSeconds:0,over60Seconds:0,nightSeconds:0,holidaySeconds:0,paidLeaveSeconds:0};
  const periodData:WorkPeriod = {
    ...totals,status:'held',reason:'pending',checkDate:date,pin,workedSeconds:null,dailySeconds:null,additionalWeeklySeconds:null,history:[],
  };
  const approved:WorkStaff = {...staff,period:{...periodData,status:'ready',reason:null,checkDate:null,workedSeconds:14400,
    dailySeconds:0,additionalWeeklySeconds:0,pin:'b'.repeat(64)},
    days:days.map(d=>d.workDate!==date ? d : {...d,status:'ready',reason:null,workedSeconds:7200,
      sources:d.sources.map(s=>({...s,state:'approved'})),pin:'b'.repeat(64)})};
  mock.read.mockResolvedValueOnce(result([{...staff,period:periodData}]))
    .mockResolvedValue(result([approved],[{...review,status:'approved',pin:'b'.repeat(64)}]));
  const write = Promise.withResolvers<unknown>();
  mock.save.mockReturnValueOnce(write.promise);
  render(view());
  const jump = await screen.findByRole('button',{name:'この内勤の承認・差戻しへ'});
  fireEvent.click(jump);
  const record = screen.getByTestId('internal-review');
  expect(record.contains(document.activeElement)).toBe(true);
  const approve = within(record).getByRole('button',{name:'内勤を承認'});
  expect(screen.queryByRole('button',{name:'勤務を締める'})).toBeNull();
  fireEvent.click(approve);
  fireEvent.click(approve);
  expect(mock.save).toHaveBeenCalledOnce();
  expect(mock.save.mock.calls[0][1]).toEqual([expect.objectContaining({
    operation:'internal',staff:staff.id,record:review.id,pin,command:{verb:'approve',breaks:[]},
  })]);
  await act(async()=>write.resolve({ok:true,data:[{status:'applied'}]}));
  await waitFor(()=>expect(screen.getByTestId('day-worked').textContent).toMatch(/実働\s+2時間/));
  fireEvent.click(screen.getByRole('tab',{name:'期間締め'}));
  await waitFor(()=>expect(screen.getByTestId('work-total').textContent).toContain('4時間'));
  expect(screen.queryByRole('button',{name:'内勤を承認'})).toBeNull();
  expect(button('勤務を締める')).toBeTruthy();
  expect(mock.read).toHaveBeenCalledTimes(2);
});

it.each(['same','history','changedDefault','missingDay','office','subject','denied','permission'] as const)(
  '原本からの戻りで同じ権限、事業所、職員の検索だけを復元する (%s)',async change=>{
    const implicit = change==='history' || change==='changedDefault';
    if (implicit || change==='missingDay') vi.setSystemTime(new Date(date+'T14:59:00Z'));
    show(period+'&workMode=actuals');
    const page = render(view());
    fireEvent.change(await screen.findByLabelText('職員名'),{target:{value:'職員 甲'}});
    fireEvent.click(button('絞り込む'));
    fireEvent.click(await screen.findByRole('button',{name:staff.name}));
    const day = await screen.findByRole('button',{name:'勤務日 '+date+' 承認待ち'});
    if (!implicit) fireEvent.click(day);
    const historySearch = window.location.search;
    expect(new URLSearchParams(historySearch).has('day')).toBe(!implicit);
    const original = screen.getAllByRole('link',{name:'原本を開く'})[0] as HTMLAnchorElement;
    const link = new URL(original.href);
    expect(link.searchParams.has('filter')).toBe(false);
    original.addEventListener('click',e=>e.preventDefault(),{once:true});
    fireEvent.click(original);
    page.unmount();
    const back = new URL(sourceReturnHref(link.searchParams)!,window.location.origin);
    // Cross midnight in Japan while the original position is still valid.
    if (change==='changedDefault') vi.setSystemTime(new Date(date+'T15:01:00Z'));
    if (change==='missingDay') back.searchParams.delete('day');
    if (change==='office') mock.org = 'second';
    if (change==='permission') mock.owner = true;
    if (change==='subject') {
      back.searchParams.set('staff',other.id);
      mock.read.mockResolvedValueOnce(result([other],[]));
    }
    if (change==='denied') mock.read.mockResolvedValueOnce({ok:false,error:{code:'FORBIDDEN',message:'権限がありません。'}});
    show(implicit ? historySearch : back.search);
    render(view());
    if (change==='denied') await screen.findByText('権限がありません。');
    else await screen.findByRole('heading',{level:1,name:/職員/});
    const restored = change==='same' || change==='history';
    expect(document.activeElement?.getAttribute('data-work-source')).toBe(restored?review.id:null);
    expect(mock.read.mock.lastCall?.[1].filter).toBe('');
    fireEvent.click(button('職員一覧へ戻る'));
    expect((await screen.findByLabelText('職員名') as HTMLInputElement).value).toBe(restored?staff.name:'');
    expect(mock.read.mock.lastCall?.[1].filter).toBe(restored?staff.name:'');
  },
);

it('一部反映後に成功分を再送せず、不明分だけを受付番号で照会する',async()=>{
  show(period+'&staff='+staff.id);
  const candidates:WorkStaff = {...staff,review:false,days:days.map((d,i)=>i<2
    ? {...d,nonwork:false,status:'held',reason:'unconfirmed',workedSeconds:null}:d)};
  mock.read.mockResolvedValue(result([candidates],[]));
  mock.save.mockResolvedValue({ok:true,data:[{status:'applied'},{status:'unknown'}]});
  mock.receipts.mockResolvedValueOnce({ok:true,data:[]});
  render(view());
  fireEvent.click(await screen.findByRole('button',{name:'未確認日を選択'}));
  fireEvent.click(button('選択した日を非勤務にする'));
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button',{name:'非勤務を確定'}));
  await screen.findByText(/1 \/ 2件反映/);
  const [,unconfirmed] = mock.save.mock.calls[0][1];
  expect(mock.receipts).toHaveBeenCalledExactlyOnceWith('org',[unconfirmed.request]);
  expect(button('選択した日を非勤務にする').hasAttribute('disabled')).toBe(true);
  mock.receipts.mockResolvedValueOnce({ok:true,data:[{request:unconfirmed.request,id:id(42)}]});
  fireEvent.click(button('結果を再確認'));
  await screen.findByText(/2 \/ 2件反映/);
  expect(mock.save).toHaveBeenCalledOnce();
  expect(mock.receipts).toHaveBeenLastCalledWith('org',[unconfirmed.request]);
  expect(button('選択した日を非勤務にする').hasAttribute('disabled')).toBe(true);
});

it('本人の原本からも同じ日の同じリンクに戻り、管理一覧を取得しない',async()=>{
  window.history.replaceState(null,'',destinations.self+period+'&day='+date+'&view=list');
  mock.read.mockResolvedValue(result([{...staff,mine:true,review:false,manage:false}],[]));
  const own = <ConfirmProvider><WorkExplorer employee embedded/></ConfirmProvider>;
  const page = render(own);
  const link = (await screen.findAllByRole('link',{name:'原本を開く'}))[1] as HTMLAnchorElement;
  const back = sourceReturnHref(new URL(link.href).searchParams);
  expect(back).toContain(destinations.self+'?');
  link.addEventListener('click',e=>e.preventDefault(),{once:true});
  fireEvent.click(link);
  page.unmount();
  window.history.replaceState(null,'',back);
  render(own);
  await waitFor(()=>expect(document.activeElement?.getAttribute('data-work-source')).toBe(id(5)));
  expect(mock.read).toHaveBeenCalledTimes(2);
  for (const [,q] of mock.read.mock.calls) expect(q).toMatchObject({employee:true,selected:'',filter:''});
});

it('締め後の差分と訂正理由を表示し、同じ職員・期間の前版を指定して締め直す',async()=>{
  vi.setSystemTime(new Date('2027-02-03T03:00:00Z'));
  show(period+'&staff='+staff.id+'&day='+date+'&workMode=closing');
  const totals = {officeOnly:false,overtimeSeconds:0,over60Seconds:0,nightSeconds:0,holidaySeconds:0,paidLeaveSeconds:0};
  const prior = {...totals,id:id(60),version:1,actor:'担当者',at:'2027-02-01T00:00:00Z',current:false,reason:null,
    workedSeconds:10800,previousSeconds:null,changes:[]};
  const seal:WorkPeriod = {...totals,pin,status:'ready',reason:null,checkDate:null,workedSeconds:14400,
    dailySeconds:0,additionalWeeklySeconds:0,history:[prior]};
  const corrected:WorkStaff = {...staff,period:seal,days:days.map(d=>d.workDate!==date ? d :
    {...d,status:'ready',reason:null,workedSeconds:7200,sources:d.sources.map(s=>({...s,state:'approved'}))})};
  const reason = '内勤の訂正を反映';
  const next = {...prior,id:id(61),version:2,reason,current:true,workedSeconds:14400,previousSeconds:10800,
    changes:[{workDate:date,before:3600,after:7200}]};
  mock.read.mockResolvedValueOnce(result([corrected],[])).mockResolvedValue(result([{
    ...corrected,period:{...seal,pin:'b'.repeat(64),history:[next,prior]},
  }],[]));
  mock.save.mockResolvedValue({ok:true,data:[{status:'applied'}]});
  render(view());
  await screen.findByText(/前回との差\s+＋1時間/);
  const close = button('訂正後の勤務を締める');
  expect(close.hasAttribute('disabled')).toBe(true);
  fireEvent.change(screen.getByLabelText(/^締め直す理由/),{target:{value:reason}});
  fireEvent.click(screen.getByRole('tab',{name:'勤務実績'}));
  expect(screen.queryByRole('button',{name:'訂正後の勤務を締める'})).toBeNull();
  fireEvent.click(screen.getByRole('tab',{name:'期間締め'}));
  expect((screen.getByRole('textbox',{name:/締め直す理由/}) as HTMLInputElement).value).toBe(reason);
  expect(mock.read).toHaveBeenCalledOnce();
  fireEvent.click(button('訂正後の勤務を締める'));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button',{name:'締めを確定'}));
  await screen.findByText('締め済み（第2版）');
  expect(mock.save).toHaveBeenCalledExactlyOnceWith('org',[expect.objectContaining({
    operation:'close',staff:staff.id,...range,pin,prior:prior.id,reason,
  })]);
  expect(screen.getByText(/過去の締め.*第1版.*実働 3時間/)).toBeTruthy();
  expect(screen.getByText(/2027-01-07 1時間 → 2時間/)).toBeTruthy();
  expect(screen.queryByRole('button',{name:'訂正後の勤務を締める'})).toBeNull();
});

it('締め直す理由を別職員・期間・前版・権限に引き継がない',async()=>{
  vi.setSystemTime(new Date('2027-02-03T03:00:00Z'));
  show(period+'&staff='+staff.id+'&workMode=closing');
  const totals = {officeOnly:false,overtimeSeconds:0,over60Seconds:0,nightSeconds:0,holidaySeconds:0,paidLeaveSeconds:0};
  const prior = {...totals,id:id(60),version:1,actor:'担当者',at:'2027-02-01T00:00:00Z',current:false,reason:null,
    workedSeconds:10800,previousSeconds:null,changes:[]};
  let seal:WorkPeriod = {...totals,pin,status:'ready',reason:null,checkDate:null,workedSeconds:14400,
    dailySeconds:0,additionalWeeklySeconds:0,history:[prior]};
  let manage = true;
  mock.read.mockImplementation(async (_org:string,q:WorkQuery)=>result(q.selected
    ? [{...(q.selected===staff.id?staff:other),manage,period:seal}]
    : [staff,other],[]));
  render(view());
  const input = () => screen.getByRole('textbox',{name:/締め直す理由/}) as HTMLInputElement;
  const fill = () => fireEvent.change(input(),{target:{value:'別対象へ渡さない合成理由'}});
  const checkEmpty = async() => {await screen.findByRole('textbox',{name:/締め直す理由/});expect(input().value).toBe('');};
  await checkEmpty();
  fill();
  fireEvent.click(button('職員一覧へ戻る'));
  fireEvent.click(await screen.findByRole('button',{name:other.name+' 締め状態を確認'}));
  await checkEmpty();
  fill();
  fireEvent.click(button('前月'));
  await checkEmpty();
  fill();
  fireEvent.click(screen.getByRole('tab',{name:'勤務実績'}));
  seal={...seal,history:[{...prior,id:id(61),version:2}]};
  const readsBefore=mock.read.mock.calls.length;
  fireEvent.click(button('勤務実績を更新'));
  await waitFor(()=>expect(mock.read.mock.calls.slice(readsBefore).some(([,q])=>q.selected===other.id)).toBe(true));
  await waitFor(()=>expect(button('勤務実績を更新').hasAttribute('disabled')).toBe(false));
  fireEvent.click(screen.getByRole('tab',{name:'期間締め'}));
  await checkEmpty();
  fill();
  manage=false;
  fireEvent.click(button('勤務実績を更新'));
  await waitFor(()=>expect(input().value).toBe(''));
  expect(mock.save).not.toHaveBeenCalled();
});

it('月初の日々の確認は未来・今日の通常予定を除き、未来の実際の休暇申請と矛盾は残す',async()=>{
  vi.setSystemTime(new Date('2027-01-02T03:00:00Z'));
  const waiting = {
    id:id(41),previous:null,kind:'leave' as const,state:'pending' as const,actor:null,at:'2027-01-02T00:00:00Z',
    reason:null,start:null,end:null,seconds:0,mine:true,active:true,unit:'day' as const,leaveId:id(42),minutes:480,
  };
  const month:WorkDay[] = days.map((d,i)=>({
    ...d,status:'held',reason:i===2 || i===1 ? 'planned' : i===3 ? 'pending' : i===4 ? 'source_conflict' : 'unconfirmed',
    workedSeconds:null,plannedSeconds:i===2 || i===1 ? 3600 : 0,nonwork:false,
    plans:i===2 || i===1 ? [[32400,36000]] : [],history:i===3 ? [waiting] : [],pending:[],sources:[],
  }));
  const person = {...staff,days:month};
  const clear = {...other,days:month.map((d,i)=>i===0 ? {...d,status:'ready' as const,nonwork:true,reason:null,workedSeconds:0}
    : i===3 || i===4 ? {...d,reason:'unconfirmed',history:[]} : d)};
  mock.read.mockImplementation(async (_org:string,q:WorkQuery)=>result(q.selected?[person]:[person,clear],[]));
  render(view());
  const list = await screen.findByRole('list',{name:'対応事項'});
  expect(screen.getByRole('heading',{name:/表示中の対応事項 3件/})).toBeTruthy();
  expect(within(list).getByRole('button',{name:staff.name+' 2027-01-01 勤務の有無を確認'})).toBeTruthy();
  expect(within(list).getByRole('button',{name:staff.name+' 2027-01-04 承認待ちを確認'})).toBeTruthy();
  expect(within(list).queryByRole('button',{name:/2027-01-0[23] /})).toBeNull();
  expect(within(list).queryByRole('button',{name:other.name})).toBeNull();
  expect(list.textContent).not.toContain(other.name);
  expect(screen.queryByRole('table')).toBeNull();
  expect(screen.queryByRole('region',{name:/内訳/})).toBeNull();
  expect(screen.queryByRole('button',{name:'申請を承認'})).toBeNull();
  expect(mock.read).toHaveBeenCalledOnce();
  const target = within(list).getByRole('button',{name:staff.name+' 2027-01-04 承認待ちを確認'});
  fireEvent.click(target);
  const detail = await screen.findByRole('region',{name:/01\/04.*内訳/});
  expect(within(detail).getByRole('button',{name:'申請を承認'})).toBeTruthy();
  const calendar = screen.getByText('勤務実績を確認',{selector:'summary'}).closest('details')!;
  expect(calendar.open).toBe(false);
  calendar.open=true;
  expect(button('勤務日 2027-01-02 今日・進行中')).toBeTruthy();
  expect(button('勤務日 2027-01-03 予定あり')).toBeTruthy();
  expect(button('勤務日 2027-01-05 要確認')).toBeTruthy();
  expect(screen.queryByRole('button',{name:'勤務を締める'})).toBeNull();
  expect(mock.save).not.toHaveBeenCalled();
  expect(mock.read).toHaveBeenCalledTimes(2);
  const recalc = new URL((within(detail).getByRole('link',{name:'この日の再計算状況'}) as HTMLAnchorElement).href);
  expect(recalc.searchParams.get('day')).toBe('2027-01-04');
  expect(recalc.searchParams.get('workMode')).toBe('daily');
  fireEvent.click(button('対応事項へ戻る'));
  expect(screen.getByRole('tab',{name:'日々の確認'}).getAttribute('aria-selected')).toBe('true');
  const restored=await screen.findByRole('button',{name:staff.name+' 2027-01-04 承認待ちを確認'});
  expect(document.activeElement).toBe(restored);
  expect(mock.read).toHaveBeenCalledTimes(2);

});

it('給与から受け取った在籍期間で締め、範囲外の依存日確認後に名目給与期間ではなく元の実期間へ戻る',async()=>{
  const actual = {start:'2026-12-14',end:'2026-12-16'};
  const nominal = [staff.id,id(8),'2026-11-16','2026-12-16'].join('/');
  show('?'+new URLSearchParams({...actual,staff:staff.id,payrollMonth:'2026-12',payrollRow:nominal}));
  mock.payroll = true;
  const totals = {officeOnly:false,overtimeSeconds:0,over60Seconds:0,nightSeconds:0,holidaySeconds:0,paidLeaveSeconds:0};
  const held:WorkPeriod = {...totals,status:'held',reason:'prior_week',checkDate:'2026-11-30',pin,
    workedSeconds:null,dailySeconds:null,additionalWeeklySeconds:null,history:[]};
  const ready:WorkPeriod = {...held,status:'ready',reason:null,checkDate:null,workedSeconds:7200,dailySeconds:0,additionalWeeklySeconds:0};
  const target = {...staff,period:held,days:[{...days[4],workDate:actual.start},{...days[4],workDate:'2026-12-15'}]};
  const dependency = {...staff,period:ready,days:[{...days[4],workDate:'2026-11-30'}]};
  mock.read.mockResolvedValueOnce(result([target],[]))
    .mockResolvedValueOnce(result([dependency],[]))
    .mockResolvedValue(result([{...target,period:ready}],[]));
  mock.save.mockResolvedValue({ok:true,data:[{status:'applied'}]});
  render(view());
  const jump = await screen.findByRole('button',{name:'2026-11-30 の勤務を確認'});
  expect(screen.getByRole('tab',{name:'期間締め'}).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByText(/給与管理から開いた職員・表示期間\s+2026-12-14〜2026-12-15/)).toBeTruthy();
  expect(screen.getByRole('heading',{name:'勤務の締め'}).compareDocumentPosition(
    screen.getByRole('heading',{name:'2026-12-14〜2026-12-15の勤務'})) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  fireEvent.click(jump);
  await screen.findByRole('region',{name:/11\/30.*内訳/});
  expect(mock.read.mock.lastCall?.[1]).toMatchObject({start:'2026-11-01',end:'2026-12-01',selected:staff.id});
  expect(screen.queryByRole('button',{name:'勤務を締める'})).toBeNull();
  expect(new URLSearchParams(window.location.search).get('closeStart')).toBe(actual.start);
  fireEvent.click(button('元の締め期間に戻る'));
  const close = await screen.findByRole('button',{name:'勤務を締める'});
  expect(mock.read.mock.lastCall?.[1]).toMatchObject({...actual,selected:staff.id});
  expect(screen.getByText(/給与管理から開いた職員・表示期間\s+2026-12-14〜2026-12-15/)).toBeTruthy();
  expect(screen.queryByRole('button',{name:'元の締め期間に戻る'})).toBeNull();
  fireEvent.click(close);
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button',{name:'締めを確定'}));
  await waitFor(()=>expect(mock.save).toHaveBeenCalledExactlyOnceWith('org',[expect.objectContaining({
    operation:'close',staff:staff.id,...actual,pin,prior:'',
  })]));
});

it('給与起点でも自分で選んだ別期間を締められ、日を選ばず一覧へ戻っても期間締めタブを保つ',async()=>{
  vi.setSystemTime(new Date('2027-02-03T03:00:00Z'));
  const payrollRow = [staff.id,id(8),range.start,range.end].join('/');
  const december = {start:'2026-12-01',end:'2027-01-01'};
  const nextPin = 'd'.repeat(64);
  show(period+'&staff='+staff.id+'&payrollMonth=2027-01&payrollRow='+payrollRow);
  mock.payroll = true;
  const totals = {officeOnly:false,overtimeSeconds:0,over60Seconds:0,nightSeconds:0,holidaySeconds:0,paidLeaveSeconds:0};
  const ready:WorkPeriod = {...totals,status:'ready',reason:null,checkDate:null,pin,
    workedSeconds:7200,dailySeconds:0,additionalWeeklySeconds:0,history:[]};
  const januaryStaff = {...staff,period:ready};
  const decemberStaff = {...staff,period:{...ready,pin:nextPin},days:days.map(d=>({...d,workDate:'2026-12-'+d.workDate.slice(-2)}))};
  mock.read.mockImplementation(async (_org:string,q:WorkQuery)=>result(q.selected ?
    [q.start===range.start ? januaryStaff : decemberStaff] : [decemberStaff],[]));
  mock.save.mockResolvedValue({ok:true,data:[{status:'applied'}]});
  render(view());
  await screen.findByRole('button',{name:'勤務を締める'});
  expect(screen.getByRole('tab',{name:'期間締め'}).getAttribute('aria-selected')).toBe('true');
  expect(new URLSearchParams(window.location.search).has('day')).toBe(false);
  fireEvent.click(button('前月'));
  await screen.findByText(/給与管理から開いた職員・表示期間\s+2026-12-01〜2026-12-31/);
  await waitFor(()=>expect(mock.read.mock.lastCall?.[1]).toMatchObject({...december,selected:staff.id}));
  expect(new URLSearchParams(window.location.search).has('closeStart')).toBe(false);
  expect(screen.queryByRole('button',{name:'元の締め期間に戻る'})).toBeNull();
  const back = new URL((screen.getByRole('link',{name:'給与管理へ戻る'}) as HTMLAnchorElement).href);
  expect(back.searchParams.get('payrollRow')).toBe(payrollRow);
  fireEvent.click(await screen.findByRole('button',{name:'勤務を締める'}));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button',{name:'締めを確定'}));
  await waitFor(()=>expect(mock.save).toHaveBeenCalledExactlyOnceWith('org',[expect.objectContaining({
    operation:'close',staff:staff.id,...december,pin:nextPin,prior:'',
  })]));
  fireEvent.click(button('職員一覧へ戻る'));
  await screen.findByRole('button',{name:staff.name+' 締め状態を確認'});
  expect(screen.getByRole('tab',{name:'期間締め'}).getAttribute('aria-selected')).toBe('true');
  expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual({...december,workMode:'closing'});
});

it('給与から開いた締め詳細から日を選ばず職員一覧へ戻る場合も、期間締めの目的を保持する',async()=>{
  const payrollRow = [staff.id,id(8),range.start,range.end].join('/');
  show(period+'&staff='+staff.id+'&payrollMonth=2027-01&payrollRow='+payrollRow);
  mock.payroll = true;
  render(view());
  await screen.findByRole('heading',{level:1,name:/職員 甲/});
  expect(new URLSearchParams(window.location.search).has('workMode')).toBe(false);
  expect(new URLSearchParams(window.location.search).has('day')).toBe(false);
  fireEvent.click(button('職員一覧へ戻る'));
  await screen.findByRole('button',{name:staff.name+' 締め状態を確認'});
  expect(screen.getByRole('tab',{name:'期間締め'}).getAttribute('aria-selected')).toBe('true');
  expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual({...range,workMode:'closing'});
});

it('対応一覧に同じ日と内勤原本を重複表示せず、初期表示では正規の承認フォームを開かない',async()=>{
  render(view());
  const list=await screen.findByRole('list',{name:'対応事項'});
  expect(within(list).getAllByRole('button')).toHaveLength(1);
  expect(within(list).getByRole('button',{name:staff.name+' '+date+' 承認待ちを確認'})).toBeTruthy();
  expect(within(list).getByText('内勤承認待ち 1件')).toBeTruthy();
  expect(screen.queryByRole('button',{name:'内勤を承認'})).toBeNull();
  expect(screen.getByText(/未取得の日は件数に含めていません/)).toBeTruthy();
  expect(mock.read).toHaveBeenCalledOnce();
});

it('内勤承認のみの担当者は、日別勤務を取得せず内勤の承認対象を直接開ける',async()=>{
  const permitted={...staff,manage:false,days:[],period:null};
  mock.read.mockResolvedValue(result([permitted],[review]));
  render(view());
  const list=await screen.findByRole('list',{name:'対応事項'});
  const action=within(list).getByRole('button',{name:/職員 甲.+内勤原本の承認/});
  expect(screen.queryByRole('button',{name:'内勤を承認'})).toBeNull();
  fireEvent.click(action);
  const record=await screen.findByTestId('internal-review');
  expect(record.contains(document.activeElement)).toBe(true);
  expect(within(record).getByRole('button',{name:'内勤を承認'})).toBeTruthy();
  expect(screen.queryByRole('button',{name:/勤務日 /})).toBeNull();
  expect(screen.queryByRole('button',{name:'勤務を締める'})).toBeNull();
  expect(mock.read).toHaveBeenCalledTimes(2);
});

it('複数ページで取得済み対応0件を全対象の完了として表示しない',async()=>{
  const cleared={...staff,days:days.map(d=>({...d,reason:null,status:'ready' as const,workedSeconds:0,nonwork:true,sources:[],history:[],pending:[]}))};
  mock.read.mockImplementation(async (_org:string,q:WorkQuery)=>({
    ...result(q.page===0?[cleared]:[staff],[]),data:{...result(q.page===0?[cleared]:[staff],[]).data,count:24},
  }));
  render(view());
  await screen.findByRole('heading',{name:'表示中の対応事項はありません'});
  expect(screen.queryByText('日々の確認は完了しました')).toBeNull();
  expect(screen.queryByRole('button',{name:staff.name})).toBeNull();
  fireEvent.click(button('次のページ'));
  await screen.findByRole('heading',{name:/表示中の対応事項 1件/});
  expect(mock.read.mock.lastCall?.[1].page).toBe(1);
});

it('締め一覧は選択前の勤務日数から実勤務期間・締め可能・締め済みを推測しない',async()=>{
  show(period+'&workMode=closing');
  mock.read.mockResolvedValueOnce(result([staff,other],[]));
  const totals={officeOnly:false,overtimeSeconds:0,over60Seconds:0,nightSeconds:0,holidaySeconds:0,paidLeaveSeconds:0};
  const ready:WorkPeriod={...totals,status:'ready',reason:null,checkDate:null,pin,workedSeconds:7200,dailySeconds:0,additionalWeeklySeconds:0,history:[]};
  mock.read.mockResolvedValue(result([{...staff,period:ready}],[]));
  render(view());
  const action=await screen.findByRole('button',{name:staff.name+' 締め状態を確認'});
  expect(screen.getByText(/締め済み件数は未取得/)).toBeTruthy();
  expect(screen.getAllByText('締め状態未取得')).toHaveLength(2);
  expect(screen.queryByTestId('work-total')).toBeNull();
  expect(mock.read).toHaveBeenCalledOnce();
  fireEvent.click(action);
  await screen.findByRole('button',{name:'勤務を締める'});
  expect(screen.getByTestId('work-total').textContent).toContain('2時間');
  expect(mock.read.mock.lastCall?.[1]).toMatchObject({...range,selected:staff.id});
  expect(mock.read).toHaveBeenCalledTimes(2);
});

it.each(['name','group'])('絞り込み %s 後の対応0件を全対象の完了として表示しない',async filter=>{
  const cleared={...other,days:days.map(d=>({...d,reason:null,status:'ready' as const,workedSeconds:0,nonwork:true,sources:[],history:[],pending:[]}))};
  const groupId=id(90);
  mock.read.mockImplementation(async (_org:string,q:WorkQuery)=>result(q.filter || q.group?[cleared]:[staff,cleared],[]));
  if (filter==='group') show(period+'&group='+groupId);
  render(view());
  if (filter==='name') {
    await screen.findByRole('heading',{name:/表示中の対応事項 1件/});
    screen.getByText('絞り込み',{selector:'summary'}).closest('details')!.open=true;
    fireEvent.change(screen.getByLabelText('職員名'),{target:{value:cleared.name}});
    fireEvent.click(button('絞り込む'));
  }
  await screen.findByRole('heading',{name:'表示中の対応事項はありません'});
  expect(screen.queryByText('日々の確認は完了しました')).toBeNull();
  expect(screen.queryByText('追加の対応はありません。')).toBeNull();
  expect(mock.read.mock.lastCall?.[1]).toMatchObject(filter==='name'?{filter:cleared.name}:{group:groupId});
});

it('同じ職員・日・版のまま表示目的を切り替えても勤務補完の未保存入力を失わない',async()=>{
  render(view());
  fireEvent.click(await screen.findByRole('button',{name:staff.name+' '+date+' 承認待ちを確認'}));
  const pane=await screen.findByRole('region',{name:/01\/07.*内訳/});
  const correction=within(pane).getByText('勤務の補完・訂正',{selector:'summary'}).closest('details')!;
  correction.open=true;
  const input=within(pane).getByLabelText(/^補完・訂正の理由/) as HTMLInputElement;
  fireEvent.change(input,{target:{value:'保存前の合成理由'}});
  for (const tab of ['勤務実績','期間締め','日々の確認']) {
    fireEvent.click(screen.getByRole('tab',{name:tab}));
    const current=await screen.findByRole('region',{name:/01\/07.*内訳/});
    expect(current).toBe(pane);
    expect(correction.open).toBe(true);
    expect(within(current).getByLabelText(/^補完・訂正の理由/)).toBe(input);
    expect(input.value).toBe('保存前の合成理由');
  }
  expect(mock.read).toHaveBeenCalledTimes(2);
  expect(mock.save).not.toHaveBeenCalled();
});
