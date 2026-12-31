import { beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import WorkflowList from './workflow/page';
import MultiOfficeList from './admin/permissions/multi-office/page';
import DutyList from './duty-orders/page';
import { ownComparisonLinks } from './me/ownComparisonLinks';

const ports = vi.hoisted(() => ({ rpc: vi.fn(), scope: vi.fn(), entry:vi.fn(), self:vi.fn() }));
vi.mock('./readAuthorizedEntry', () => ({readAuthorizedAttendanceV2Entry:ports.entry}));
vi.mock('@/features/attendance-v2/access/selfReadContext', () => ({readAttendanceV2SelfContext:ports.self}));
vi.mock('@/utils/supabase/auth', () => ({ createSessionClient: async () => ({ rpc: ports.rpc }) }));
vi.mock('./me/readSelfAttendanceWorkspace', () => ({ readSelfAttendanceActiveWorkspace: ports.scope }));
vi.mock('@/features/attendance-v2/access/runtimeSwitch', () => ({ isAttendanceV2RuntimePermitted: () => true }));

const id = (n: number) => '25120000-1000-4000-8000-'+String(n).padStart(12,'0');
const scope = { organizationId:id(100),actorId:id(101),sessionId:id(102) };
const day = '2026-12-23';
const render = (element: React.ReactNode) => renderToStaticMarkup(<ThemeProvider theme={theme}>{element}</ThemeProvider>);

beforeEach(() => { vi.resetAllMocks(); ports.scope.mockResolvedValue(scope); ports.entry.mockResolvedValue({kind:'available'}); });

it('案件ページを開くと認可された番号だけから前後リンク・詳細リンクを表示する', async () => {
  ports.rpc.mockResolvedValue({ error:null, data:{
    rows:Array.from({length:20},(_,i)=>({ticket:id(i+21),own:true,phase:'draft',purpose:'leave_effect',day})),
    next:id(40),previous:id(21),
  } });
  const html = render(await WorkflowList({searchParams:Promise.resolve({after:id(20)})}));
  expect(ports.rpc).toHaveBeenCalledWith('list_attendance_v2_workflow_page', {p_org:scope.organizationId,p_after:id(20),p_reverse:false});
  expect(html).toContain('/app/attendance-v2/workflow/'+id(40));
  expect(html).toContain('/app/attendance-v2/workflow?before='+id(21));
  expect(html).toContain('/app/attendance-v2/workflow?after='+id(40));
  expect(html).not.toContain('/app/attendance-v2/workflow/'+id(41));
});

it('通算決裁11件目へ移動し、許可済みでない後続を類推したリンクは出さない', async () => {
  ports.rpc.mockResolvedValue({ error:null, data:{rows:[{task:id(11),day,state:'pending'}],next:null,previous:id(11)} });
  const html = render(await MultiOfficeList({searchParams:Promise.resolve({after:id(10)})}));
  expect(ports.rpc).toHaveBeenCalledWith('list_attendance_v2_multi_office_tasks_page',{p_org:scope.organizationId,p_after:id(10),p_reverse:false});
  expect(html).toContain('/app/attendance-v2/admin/permissions/multi-office/'+id(11));
  expect(html).toContain('前の案件');
  expect(html).not.toContain('次の案件');
});

it('勤務日の21件目で通常の署名確認を表示し、ページを開いただけでは署名しない', async () => {
  const startSecond = Date.parse(day+'T09:00:00+09:00')/1000;
  const card = {status:'ready',workDate:day,strategy:'exceptions',worker:'合成職員21',sourceRevision:null,
    intervals:[{kind:'work',startSecond,endSecond:startSecond+60}],workedSeconds:60,signed:false,policyVersion:1,
    basis:id(80),expiresAt:'2027-01-01T00:00:00+09:00'};
  ports.rpc.mockResolvedValue({error:null,data:{rows:[{orderId:id(21),card}],previous:id(21),next:null}});
  const html = render(await DutyList({searchParams:Promise.resolve({day,after:id(20)})}));
  expect(ports.rpc.mock.calls).toEqual([['list_attendance_v2_duty_orders_page',{p_org:scope.organizationId,p_day:day,p_after:id(20),p_reverse:false}]]);
  expect(html).toContain('合成職員21');
  expect(html).toContain('この内容を確認');
  expect(html).toContain('day='+day+'&amp;before='+id(21));
});

it('空の続きと認可失効を区別し、以前のページに戻れる', async () => {
  const args = {searchParams:Promise.resolve({after:id(40),from:'a:'+id(20)})};
  ports.rpc.mockResolvedValueOnce({error:null,data:{rows:[],previous:null,next:null}});
  const empty = render(await WorkflowList(args));
  expect(empty).toContain('この方向に続きの案件はありません。');
  expect(empty).toContain('/app/attendance-v2/workflow?after='+id(20));
  ports.rpc.mockResolvedValueOnce({error:null,data:null});
  const held = render(await WorkflowList(args));
  expect(held).toContain('現在の一覧をすべて確認できていません。');
  expect(held).not.toContain('この方向に続きの案件はありません');
});

it('一覧読込中にセッションが変わったら、取得した案件を画面に出さない', async () => {
  ports.rpc.mockResolvedValue({error:null,data:{rows:[{task:id(11),day,state:'pending'}],previous:id(11),next:null}});
  ports.scope.mockResolvedValueOnce(scope).mockResolvedValueOnce({...scope,sessionId:id(104)});
  const html=render(await MultiOfficeList({searchParams:Promise.resolve({after:id(10)})}));
  expect(html).not.toContain('/app/attendance-v2/admin/permissions/multi-office/'+id(11));
  expect(html).toContain('現在の一覧をすべて確認できていません。');
});

it('既知の入口では0件と上限後未確定を同一表示し、案件の存在・件数を明かさない', async () => {
  const first = {searchParams:Promise.resolve({})};
  for (const route of [WorkflowList, MultiOfficeList, DutyList]) {
    ports.rpc.mockResolvedValueOnce({error:null,data:null});
    const held = render(await route(first));
    ports.rpc.mockResolvedValueOnce({error:null,data:{rows:[],next:null,previous:null}});
    expect(render(await route(first))).toEqual(held);
    expect(held).toContain('現在の一覧をすべて確認できていません。');
    expect(held).toContain('一覧を再確認');
    for (const hidden of [id(120),'決裁待ち','勤怠の申請案件','この日に表示できる案件はありません','署名済み','第121件'])
      expect(held).not.toContain(hidden);
    ports.entry.mockResolvedValueOnce({kind:'hidden'});
    ports.rpc.mockResolvedValueOnce({error:null,data:null});
    await expect(route(first)).rejects.toThrow();
  }
});

it('本人の既知の閲覧権限を再確認し、通知0件と読めない一覧の違いを表示しない', async () => {
  const self = {status:'available-context',mode:'formal',actorId:scope.actorId,organizationId:scope.organizationId,
    grantVersion:1,modeVersion:1,staffId:id(105)};
  ports.self.mockResolvedValue(self);
  ports.rpc.mockResolvedValueOnce({error:null,data:null});
  const held=render(await ownComparisonLinks());
  ports.rpc.mockResolvedValueOnce({error:null,data:[]});
  expect(render(await ownComparisonLinks())).toEqual(held);
  expect(held).toContain('お知らせを再確認');
  expect(held).not.toContain(id(120));
  ports.self.mockResolvedValueOnce(self).mockResolvedValueOnce({...self,organizationId:id(200)});
  ports.rpc.mockResolvedValueOnce({error:null,data:null});
  expect(await ownComparisonLinks()).toBeNull();
  ports.self.mockResolvedValueOnce({...self,actorId:id(201)});
  expect(await ownComparisonLinks()).toBeNull();
});

it('未確定または0件の勤務日から、同じ日付選択で別日の案件へ進める', async () => {
  const first = {searchParams:Promise.resolve({day})};
  ports.rpc.mockResolvedValueOnce({error:null,data:null});
  const held = render(await DutyList(first));
  ports.rpc.mockResolvedValueOnce({error:null,data:{rows:[],next:null,previous:null}});
  expect(render(await DutyList(first))).toEqual(held);
  // Identify the ordinary date-selector GET (the other form retries the same day).
  const form = [...held.matchAll(/<form[^>]*>[\s\S]*?<\/form>/gu)].map(match=>match[0])
    .find(value=>value.includes('指定日を表示'));
  expect(form).toBeDefined();
  expect(form).toContain('method="get"');
  expect(form).toContain('action="/app/attendance-v2/duty-orders"');
  expect(form).toContain('name="day"');
  expect(form).toContain('type="date"');
  expect(form).toContain('value="'+day+'"');
  expect(form).not.toMatch(/name="(?:after|before|from)"/);

  const selected = '2026-12-24';
  const startSecond = Date.parse(selected+'T09:00:00+09:00')/1000;
  const card = {status:'ready',workDate:selected,strategy:'exceptions',worker:'別日の合成職員',sourceRevision:null,
    intervals:[{kind:'work',startSecond,endSecond:startSecond+60}],workedSeconds:60,signed:false,policyVersion:1,
    basis:id(80),expiresAt:'2027-01-01T00:00:00+09:00'};
  ports.rpc.mockResolvedValueOnce({error:null,data:{rows:[{orderId:id(21),card}],previous:null,next:null}});
  const destination = render(await DutyList({searchParams:Promise.resolve({day:selected})}));
  expect(ports.rpc).toHaveBeenLastCalledWith('list_attendance_v2_duty_orders_page',
    {p_org:scope.organizationId,p_day:selected,p_reverse:false});
  expect(destination).toContain('別日の合成職員');
  expect(destination).toContain('この内容を確認');
  expect(ports.rpc.mock.calls.every(([name])=>name==='list_attendance_v2_duty_orders_page')).toBe(true);
});
