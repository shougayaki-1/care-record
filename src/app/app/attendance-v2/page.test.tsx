import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import AttendanceV2EntryPage from './page';

vi.mock('./admin/permissions/multi-office/inbox', () => ({ multiOfficeInbox: async () => null }));

vi.mock('./workflow/access', () => ({ workflowLinks: async () => null }));

const fake=vi.hoisted(()=>({
  history:vi.fn(),entry:vi.fn(),notFound:vi.fn(()=>{ throw new Error('synthetic notFound'); }),
  reviewWorkspace:vi.fn(),manualWorkspace:vi.fn(),readManualDay:vi.fn(),ordinaryInbox:vi.fn(),selfActuals:vi.fn(),monthRevision:vi.fn(),ownCorrection:vi.fn(),additional:vi.fn(),
}));
vi.mock('./admin/formal-mode/operationsServer',()=>({ readStoppedHistory:async()=>fake.history() }));
const syntheticId=(n:number)=>'21400000-5000-4000-8000-'+String(n).padStart(12,'0');
vi.mock('./admin/closing/monthRevisionEntryWeb',()=>({
  MONTH_REVISION_ENTRY_PATH:'/app/attendance-v2/admin/closing/revisions', readMonthRevisionEntry:fake.monthRevision,
}));
vi.mock('./admin/closing/monthRevisionEntryPorts',()=>({monthRevisionEntryPorts:{}}));
vi.mock('./manualRevisionServer',()=>({readOwnCorrectionEntry:fake.ownCorrection}));
vi.mock('./initial-reviews/workbench/pendingReviewWeb',()=>({pendingReviewPath:'/app/attendance-v2/initial-reviews/workbench'}));
vi.mock('./admin/identity/additional/tasks/identityTaskInbox',()=>({identityTaskInboxPath:'/app/attendance-v2/admin/identity/additional/tasks'}));
vi.mock('./admin/setup-tasks/setupTaskInbox',()=>({setupTaskInboxPath:'/app/attendance-v2/admin/setup-tasks'}));
vi.mock('./admin/schedules/scheduleWorkbench',()=>({SCHEDULE_WORKBENCH:'/app/attendance-v2/admin/schedules'}));
vi.mock('@/features/attendance-v2/ordinary-payroll/ordinaryPayrollTasksWeb',()=>({ORDINARY_PAYROLL_TASK_PATH:'/app/attendance-v2/payroll/ordinary'}));
vi.mock('./rootAdditionalEntryWeb',()=>({readAdditionalRootEntries:fake.additional}));
vi.mock('./rootAdditionalEntryPorts',()=>({additionalRootEntryPorts:{}}));
vi.mock('./readAuthorizedEntry',()=>({ readAuthorizedAttendanceV2Entry:fake.entry }));
vi.mock('next/navigation',()=>({ notFound:fake.notFound }));
vi.mock('./admin/permissions/ordinary-approval/ordinaryApprovalInboxPorts',()=>({
  ordinaryApprovalInboxHandler: { read:fake.ordinaryInbox },
}));
vi.mock('./me/actuals/selfVerifiedActualsWeb',()=>({
  readSelfVerifiedActualsEntry:fake.selfActuals,
}));
vi.mock('./me/actuals/selfVerifiedActualsPorts',()=>({selfVerifiedActualsPorts:{}}));
vi.mock('./initial-reviews/manualInitialReviewPorts',()=>({
  manualInitialReviewPorts: { permitted:()=>true,readWorkspace:fake.reviewWorkspace },
}));
vi.mock('./me/manual/manualOwnEntryPorts',()=>({
  manualOwnEntryPorts: { permitted:()=>true,readWorkspace:fake.manualWorkspace,readDay:fake.readManualDay },
}));

const noneChoice={propose:false,confirm:false,selected:false};
const noneSection11={calculationCandidate:false,ordinaryRuleHistory:false,payrollCandidate:false,allocationClaims:false,allocationValuePolicies:false,assignedClose:false,externalOwnDay:null,externalAdminDay:null,visitDutyOwnDay:null,visitDutyAdminDay:null,calendarRange:null,calendarOwnMonth:null,payrollSource:noneChoice,payrollItemMaster:noneChoice,payrollValueEvidence:noneChoice,workerBinding:[],ordinaryRule:{propose:false,confirm:false}};
const none={section11:noneSection11,identity:false,setup:false,officeSource:false,officePrepare:false,officeGrant:false,taskPhases:{identity:[],setup:[],officeSource:[],officeGrant:[]},scheduleDay:null,pendingMonth:null,payrollMonth:null};

async function renderEntry() {
  const element=await AttendanceV2EntryPage();
  return renderToStaticMarkup(<ThemeProvider theme={theme}>{element}</ThemeProvider>);
}

describe('V2 navigation entry render',()=>{
  beforeEach(()=>{
    vi.resetAllMocks();
    fake.notFound.mockImplementation(()=>{ throw new Error('synthetic notFound'); });
    fake.history.mockResolvedValue(null);
    fake.reviewWorkspace.mockResolvedValue(null);
    fake.manualWorkspace.mockResolvedValue(null);
    fake.ordinaryInbox.mockResolvedValue(null);
    fake.selfActuals.mockResolvedValue(false);
    fake.monthRevision.mockResolvedValue(null);
    fake.ownCorrection.mockResolvedValue(false);
    fake.additional.mockResolvedValue(none);
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','true');
  });
  afterEach(()=>vi.unstubAllEnvs());

  it('normally stopped members see only their prior closing receipts', async () => {
    fake.history.mockResolvedValue({data:[{month:'2026-10-01',reopened:false}]});
    const markup=await renderEntry();
    expect(markup).toContain('自分の月締め履歴');
    expect(markup).toContain('2026-10');
    expect(fake.entry).not.toHaveBeenCalled();
    expect(fake.additional).not.toHaveBeenCalled();
  });
  it('returns not found without reads when OFF, and hides missing grants',async()=>{
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','false');
    await expect(AttendanceV2EntryPage()).rejects.toThrow('synthetic notFound');
    expect(fake.entry).not.toHaveBeenCalled();
    expect(fake.additional).not.toHaveBeenCalled();
    expect(fake.reviewWorkspace).not.toHaveBeenCalled();
    expect(fake.manualWorkspace).not.toHaveBeenCalled();
    expect(fake.ordinaryInbox).not.toHaveBeenCalled();
    expect(fake.selfActuals).not.toHaveBeenCalled();
    expect(fake.monthRevision).not.toHaveBeenCalled();
    expect(fake.ownCorrection).not.toHaveBeenCalled();
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','true');
    fake.entry.mockResolvedValue({ kind:'hidden' });
    await expect(AttendanceV2EntryPage()).rejects.toThrow('synthetic notFound');
  });
  it('discards a navigation receipt when disabled while awaiting it',async()=>{
    fake.entry.mockImplementation(async () => {
      vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','false');
      return { kind:'available',selfCurrent:true,selfComparison:true,settings:'unavailable' };
    });
    await expect(AttendanceV2EntryPage()).rejects.toThrow('synthetic notFound');
  });
  it('offers the assigned ticket inbox with no revision, payroll or review permission implied', async()=>{
    fake.entry.mockResolvedValue({kind:'hidden'});
    fake.additional.mockResolvedValue({...none,section11:{...noneSection11,assignedClose:true}});
    const html=await renderEntry();
    expect(html).toContain('href="/app/attendance-v2/admin/closing/inbox"');
    expect(html).toContain('現在の一覧をすべて確認できていません。');
    expect(html).toContain('一覧を再確認');
    expect(html).not.toContain('/app/attendance-v2/admin/closing/revisions');
    expect(html).not.toContain('/app/attendance-v2/initial-reviews');
    expect(html).not.toContain('/app/attendance-v2/payroll/');
  });
  it('routes an independently admitted subject or reviewer to their own visit-day work, never inferring the counterpart grant',async()=>{
    fake.entry.mockResolvedValue({kind:'hidden'});
    const own='/app/attendance-v2/me/visit-duty?date=2026-06-01';
    const admin='/app/attendance-v2/admin/visit-duty?date=2026-06-02';
    fake.additional.mockResolvedValue({...none,section11:{...noneSection11,visitDutyOwnDay:'2026-06-01'}});
    let html=await renderEntry();
    expect(html).toContain('href="'+own+'"');
    expect(html).not.toContain('href="'+admin+'"');
    fake.additional.mockResolvedValue({...none,section11:{...noneSection11,visitDutyAdminDay:'2026-06-02'}});
    html=await renderEntry();
    expect(html).toContain('href="'+admin+'"');
    expect(html).not.toContain('href="'+own+'"');
  });
  it('offers the generic rule history reader only with its own admission, no guessed grant or subject',async()=>{
    fake.entry.mockResolvedValue({kind:'hidden'});
    fake.additional.mockResolvedValue({...none,section11:{...noneSection11,ordinaryRule:{propose:true,confirm:false}}});
    const route='/app/attendance-v2/admin/rules/ordinary/history';
    expect(await renderEntry()).not.toContain(route);
    fake.additional.mockResolvedValue({...none,section11:{...noneSection11,ordinaryRuleHistory:true}});
    const html=await renderEntry();
    expect(html).toContain('href="'+route+'"');
    expect(html).not.toContain('href="'+route+'?');
    expect(html).not.toContain('href="/app/attendance-v2/admin/rules/ordinary"');
  });
  it('separates a monetary candidate reader from the working-time candidate route',async()=>{
    fake.entry.mockResolvedValue({kind:'hidden'});
    fake.additional.mockResolvedValue({...none,section11:{...noneSection11,calculationCandidate:true}});
    const path='/app/attendance-v2/admin/ordinary-payroll-candidate';
    expect(await renderEntry()).not.toContain(path);
    fake.additional.mockResolvedValue({...none,section11:{...noneSection11,payrollCandidate:true}});
    const candidate=await renderEntry();
    expect(candidate).toContain('href="'+path+'"');
    expect(candidate).not.toContain('href="/app/attendance-v2/admin/ordinary-calculation"');
    expect(candidate).not.toContain('href="'+path+'?');
  });
  it('discovers the evidence inbox only for an independent protected stage receipt',async()=>{
    fake.entry.mockResolvedValue({kind:'hidden'});
    fake.additional.mockResolvedValue({...none,section11:{...noneSection11,payrollValueEvidence:{propose:false,confirm:true,selected:false}}});
    const result=await renderEntry();
    expect(result).toContain('href="/app/attendance-v2/admin/ordinary-payroll-value"');
    expect(result).not.toContain('href="/app/attendance-v2/admin/ordinary-payroll-candidate"');
    expect(result).toContain('独立確認待ちの案件');
  });
  it('links only the admitted allocation-claim inbox, without a case ID or other payroll entry',async()=>{
    fake.entry.mockResolvedValue({kind:'hidden'});
    const path='/app/attendance-v2/allocation-claims';
    fake.additional.mockResolvedValue({...none,section11:{...noneSection11,allocationClaims:true}});
    const html=await renderEntry();
    expect(html).toContain('href="'+path+'"');
    expect(html).not.toContain('href="'+path+'/');
    expect(html).not.toContain('href="/app/attendance-v2/admin/ordinary-payroll-candidate"');
    fake.additional.mockResolvedValue(none);
    await expect(AttendanceV2EntryPage()).rejects.toThrow('synthetic notFound');
  });
  it('links only an admitted variable-policy inbox when no other entry is authorized',async()=>{
    fake.entry.mockResolvedValue({kind:'hidden'});
    fake.additional.mockResolvedValue({...none,section11:{...noneSection11,allocationValuePolicies:true}});
    const html=await renderEntry();
    expect(html).toContain('href="/app/attendance-v2/admin/allocation-value-policy"');
    expect(html).not.toContain('href="/app/attendance-v2/allocation-claims"');
    expect(html).not.toContain('href="/app/attendance-v2/admin/ordinary-payroll-candidate"');
  });
  it('only links the authorized actual self route; never invents a comparison, export, or payroll link',async()=>{
    fake.entry.mockResolvedValue({ kind:'available',selfCurrent:true,selfComparison:true,settings:'unavailable' });
    const html=await renderEntry();
    expect(html).toContain('href="/app/attendance-v2/me"');
    expect(html).not.toContain('/app/attendance-v2/current-schedule');
    expect(html).toContain('href="/app/attendance-v2/me/freshness"');
    expect(html).not.toContain('href="/app/attendance-v2/me/freshness?');
    expect(html).toContain('勤務予定や申請の状況を確認する画面です。確認済みの実働は表示していません。');
    expect(html).not.toContain('href="/app/attendance-v2/settings"');
    expect(html).toContain('比較結果の表示はまだ利用できません。');
    expect(html).not.toContain('href="/app/attendance-v2/compare');
    expect(html).not.toContain('href="/app/attendance-v2/payroll');
    expect(html).not.toContain('href="/app/attendance-v2/export');
  });
  it('links the assigned authority inbox after the server readback, never from the V1 role or a guessed case',async()=>{
    fake.entry.mockResolvedValue({kind:'hidden'});
    fake.ordinaryInbox.mockResolvedValue({tasks:[{stage:'review',caseId:syntheticId(4)}]});
    const html=await renderEntry();
    expect(html).toContain('href="/app/attendance-v2/admin/permissions/ordinary-approval"');
    expect(html).not.toContain(syntheticId(4));
    fake.ordinaryInbox.mockResolvedValue(null);
    await expect(AttendanceV2EntryPage()).rejects.toThrow('synthetic notFound');
  });
  it('shows each independently admitted actuals and authority inbox route without exposing case identifiers',async()=>{
    fake.entry.mockResolvedValue({kind:'hidden'});
    const caseId=syntheticId(6);
    fake.selfActuals.mockResolvedValue(true);
    let html=await renderEntry();
    expect(html).toContain('href="/app/attendance-v2/me/actuals"');
    expect(html).not.toContain('href="/app/attendance-v2/admin/permissions/ordinary-approval"');
    fake.ordinaryInbox.mockResolvedValue({tasks:[{stage:'review',caseId}]});
    html=await renderEntry();
    expect(html).toContain('href="/app/attendance-v2/me/actuals"');
    expect(html).toContain('href="/app/attendance-v2/admin/permissions/ordinary-approval"');
    expect(html).not.toContain(caseId);
    fake.selfActuals.mockResolvedValue(false);
    html=await renderEntry();
    expect(html).not.toContain('href="/app/attendance-v2/me/actuals"');
    expect(html).toContain('href="/app/attendance-v2/admin/permissions/ordinary-approval"');
  });
  it('exposes the separately authorized past-month review workbench even without today grant',async()=>{
    fake.entry.mockResolvedValue({kind:'hidden'});
    fake.additional.mockResolvedValue({...none,pendingMonth:'2026-06'});
    const html=await renderEntry();
    expect(html).toContain('href="/app/attendance-v2/initial-reviews/workbench?month=2026-06"');
    expect(html).not.toContain('href="/app/attendance-v2/initial-reviews"');
    fake.additional.mockResolvedValue(none);
    await expect(AttendanceV2EntryPage()).rejects.toThrow('synthetic notFound');
  });
  it('shows each additional authorized route only for its independent admission',async()=>{
    fake.entry.mockResolvedValue({kind:'hidden'});
    const links={identity:'/app/attendance-v2/admin/identity/additional/tasks',setup:'/app/attendance-v2/admin/setup-tasks',scheduleDay:'/app/attendance-v2/admin/schedules?day=2026-07-01',payrollMonth:'/app/attendance-v2/payroll/ordinary?month=2026-06'};
    for(const [key,href] of Object.entries(links)){
      const value=key==='identity'||key==='setup'?true:key==='scheduleDay'?'2026-07-01':'2026-06';
      fake.additional.mockResolvedValue({...none,[key]:value});
      const html=await renderEntry();expect(html).toContain('href="'+href+'"');
      for(const other of Object.values(links).filter(x=>x!==href))expect(html).not.toContain('href="'+other+'"');
    }
  });
  it('lets only an independently admitted reopener or reseal operator discover the assigned month',async()=>{
    fake.entry.mockResolvedValue({kind:'hidden'});
    fake.monthRevision.mockResolvedValue('2026-04');
    const html=await renderEntry();
    expect(html).toContain('href="/app/attendance-v2/admin/closing/revisions?month=2026-04"');
    expect(html).not.toContain('href="/app/attendance-v2/me/manual"');
    expect(html).not.toContain('href="/app/attendance-v2/admin/permissions/ordinary-approval"');
    fake.monthRevision.mockResolvedValue(null);
    await expect(AttendanceV2EntryPage()).rejects.toThrow('synthetic notFound');
  });
  it('exposes the independently authorized correction-only entry without initial-submit authority',async()=>{
    fake.entry.mockResolvedValue({kind:'hidden'});
    fake.ownCorrection.mockResolvedValue(true);
    const html=await renderEntry();
    expect(html).toContain('href="/app/attendance-v2/me/corrections"');
    expect(html).not.toContain('href="/app/attendance-v2/me/manual"');
    expect(html).not.toContain('初めて提出する日は');
    fake.ownCorrection.mockResolvedValue(false);
    await expect(AttendanceV2EntryPage()).rejects.toThrow('synthetic notFound');
  });
  it('links the fixed own-entry route only after the real day resolver admits it',async()=>{
    fake.entry.mockResolvedValue({kind:'hidden'});
    fake.manualWorkspace.mockResolvedValue({organizationId:syntheticId(1),actorId:syntheticId(2),sessionId:syntheticId(3)});
    fake.readManualDay.mockImplementation(async ({workDate}:{workDate:string})=>({
      status:'ready',workDate,modeVersion:1,grantVersion:2,bindingVersion:3,selectionRevision:4,selectionHeadVersion:5,
    }));
    const html=await renderEntry();
    expect(html).toMatch(/<a[^>]*href="\/app\/attendance-v2\/me\/manual"/u);
    expect(html).not.toContain('href="/app/attendance-v2/me"');
    expect(html).not.toContain('初めて提出する日は');
    fake.ownCorrection.mockResolvedValue(true);
    expect(await renderEntry()).toContain('初めて提出する日は');
  });
  it('grant to see a comparison explanation never links the current schedule',async()=>{
    fake.entry.mockResolvedValue({ kind:'available',selfCurrent:false,selfComparison:true,settings:'unavailable' });
    const html=await renderEntry();
    expect(html).toContain('比較結果の表示はまだ利用できません。');
    expect(html).not.toContain('href="/app/attendance-v2/current-schedule');
    expect(html).not.toContain('href="/app/attendance-v2/me/freshness');
  });
  it('links the read-only settings route on explicit grant only',async()=>{
    fake.entry.mockResolvedValue({ kind:'available',selfCurrent:false,selfComparison:false,settings:'available' });
    const html=await renderEntry();
    expect(html).toContain('href="/app/attendance-v2/settings"');
    expect(html).not.toContain('href="/app/attendance-v2/me"');
    expect(html).not.toContain('href="/app/attendance-v2/current-schedule');
    expect(html).not.toContain('href="/app/attendance-v2/me/freshness');
    expect(html).not.toContain('本人向けの勤怠比較');
  });
  it.each([
    ['officeSource','/app/attendance-v2/settings/official/tasks'],
    ['officePrepare','/app/attendance-v2/admin/permissions/office/prepare'],
    ['officeGrant','/app/attendance-v2/admin/permissions/office/tasks'],
  ] as const)('opens root for the independently admitted %s only without guessing another office permission',async(key,href)=>{
    fake.entry.mockResolvedValue({kind:'hidden'});
    fake.additional.mockResolvedValue({...none,[key]:true});
    const html=await renderEntry();
    expect(html).toContain('href="'+href+'"');
    for(const other of ['/app/attendance-v2/settings/official/tasks','/app/attendance-v2/admin/permissions/office/prepare','/app/attendance-v2/admin/permissions/office/tasks']) {
      if(other!==href)expect(html).not.toContain('href="'+other+'"');
    }
    expect(html).not.toContain('href="/app/attendance-v2/admin/setup-tasks"');
  });
  it('shows only the admitted stage group, without claiming hidden stages are held',async()=>{
    fake.entry.mockResolvedValue({kind:'hidden'});fake.selfActuals.mockResolvedValue(true);
    const html=await renderEntry();
    expect(html).toContain('aria-label="本人の勤怠"');
    for(const stage of ['設定・勤務の準備','審査・締め','算定根拠・給与の検証','設定の比較','訪問・距離・実費の根拠','変動項目の単価・実費規程'])expect(html).not.toContain('aria-label="'+stage+'"');
    expect(html).not.toContain('表示を再確認する');
    expect(html).toContain('href="/app/attendance-v2/me/actuals"');
  });
  it('orders mixed admitted purposes without adding a link or making a role assumption',async()=>{
    fake.entry.mockResolvedValue({kind:'hidden'});fake.selfActuals.mockResolvedValue(true);
    fake.additional.mockResolvedValue({...none,pendingMonth:'2026-06',payrollMonth:'2026-07',setup:true,
      section11:{...noneSection11,allocationClaims:true,allocationValuePolicies:true,calculationCandidate:true,payrollCandidate:true}});
    const html=await renderEntry();
    const groupTitles=['本人の勤怠','審査・締め','算定根拠・給与の検証','訪問・距離・実費の根拠','設定・勤務の準備','変動項目の単価・実費規程'];
    const positions=groupTitles.map(title=>html.indexOf('aria-label="'+title+'"'));
    expect(positions.every(position=>position>=0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a,b)=>a-b));
    expect([...html.matchAll(/href="(\/app\/attendance-v2[^"]*)"/gu)].map(match=>match[1])).toEqual([
      '/app/attendance-v2/me/actuals',
      '/app/attendance-v2/initial-reviews/workbench?month=2026-06',
      '/app/attendance-v2/admin/ordinary-calculation',
      '/app/attendance-v2/admin/ordinary-payroll-candidate',
      '/app/attendance-v2/payroll/ordinary?month=2026-07',
      '/app/attendance-v2/allocation-claims',
      '/app/attendance-v2/admin/setup-tasks',
      '/app/attendance-v2/admin/allocation-value-policy',
    ]);
    expect(html).not.toContain('href="/app/attendance-v2/payroll/preview"');
    expect(html).not.toContain('href="/app/attendance-v2/initial-reviews"');
    expect(html).not.toContain('aria-label="設定の比較"');
  });
  it('does not show a review group or a payroll link for a time calculation only',async()=>{
    fake.entry.mockResolvedValue({kind:'hidden'});
    fake.additional.mockResolvedValue({...none,section11:{...noneSection11,calculationCandidate:true}});
    const html=await renderEntry();
    expect(html).toContain('aria-label="算定根拠・給与の検証"');
    expect(html).not.toContain('aria-label="審査・締め"');
    expect([...html.matchAll(/href="(\/app\/attendance-v2[^"]*)"/gu)].map(match=>match[1])).toEqual([
      '/app/attendance-v2/admin/ordinary-calculation',
    ]);
  });
  it('still rejects an otherwise mixed grant set when OFF at the entrance',async()=>{
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','false');
    fake.entry.mockResolvedValue({kind:'available',selfCurrent:true,selfComparison:true,settings:'available'});
    fake.additional.mockResolvedValue({...none,pendingMonth:'2026-06',payrollMonth:'2026-07',
      section11:{...noneSection11,allocationClaims:true,allocationValuePolicies:true}});
    await expect(AttendanceV2EntryPage()).rejects.toThrow('synthetic notFound');
    expect(fake.entry).not.toHaveBeenCalled();
    expect(fake.additional).not.toHaveBeenCalled();
  });
  it('keeps an explicitly held comparison local and preserves independent authorized workflow links',async()=>{
    fake.entry.mockResolvedValue({kind:'available',selfCurrent:false,selfComparison:false,settings:'held'});
    fake.selfActuals.mockResolvedValue(true);
    fake.additional.mockResolvedValue({...none,pendingMonth:'2026-06',payrollMonth:'2026-07'});
    const html=await renderEntry();
    expect(html).toContain('これは設定照会だけの保留表示です。');
    expect(html).toContain('表示を再確認する');
    expect(html).toContain('href="/app/attendance-v2/me/actuals"');
    expect(html).toContain('href="/app/attendance-v2/initial-reviews/workbench?month=2026-06"');
    expect(html).toContain('href="/app/attendance-v2/payroll/ordinary?month=2026-07"');
    expect(html).not.toContain('href="/app/attendance-v2/settings"');
    expect(html).not.toContain('aria-label="設定・勤務の準備"');
  });
  it('shows real task-stage projections only with their direct admitted list and no implied applied state',async()=>{
    fake.entry.mockResolvedValue({kind:'hidden'});
    fake.additional.mockResolvedValue({...none,identity:true,setup:true,officeSource:true,officePrepare:true,
      taskPhases:{identity:['sign'],setup:['review'],officeSource:['start','apply'],officeGrant:[]}});
    const html=await renderEntry();
    expect(html).toContain('署名待ち');expect(html).toContain('独立確認待ち');expect(html).toContain('受付できる案件／反映待ち');
    expect(html).toContain('href="/app/attendance-v2/admin/identity/additional/tasks"');
    expect(html).toContain('href="/app/attendance-v2/admin/setup-tasks"');
    expect(html).toContain('href="/app/attendance-v2/settings/official/tasks"');
    expect(html).toContain('href="/app/attendance-v2/admin/permissions/office/prepare"');
    expect(html).not.toContain('href="/app/attendance-v2/admin/permissions/office/tasks"');
    expect(html).toContain('全体の適用済み状態を示すものではありません。');
  });
});

describe('§11 fixed current admitted root links',()=>{
  beforeEach(()=>{
    vi.resetAllMocks();fake.notFound.mockImplementation(()=>{throw Error('synthetic notFound');});
    fake.entry.mockResolvedValue({kind:'hidden'});fake.reviewWorkspace.mockResolvedValue(null);
    fake.manualWorkspace.mockResolvedValue(null);fake.ordinaryInbox.mockResolvedValue(null);fake.selfActuals.mockResolvedValue(false);
    fake.monthRevision.mockResolvedValue(null);fake.ownCorrection.mockResolvedValue(false);fake.additional.mockResolvedValue(none);
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','true');
  });
  afterEach(()=>vi.unstubAllEnvs());
  it('shows only admitted own/admin scoped destinations and explicit first-page stage labels',async()=>{
    fake.additional.mockResolvedValue({...none,section11:{
      ...noneSection11,externalOwnDay:'2026-06-01',externalAdminDay:'2026-06-02',
      calendarRange:{from:'2026-06-01',until:'2026-07-01'},calendarOwnMonth:'2026-06',
      workerBinding:['review'],ordinaryRule:{propose:true,confirm:false},
      payrollSource:{propose:false,confirm:false,selected:true},payrollItemMaster:{propose:false,confirm:true,selected:false},
    }});
    const html=await renderEntry();
    for(const path of ['/me/external-work?date=2026-06-01','/admin/external-work?date=2026-06-02','/admin/holiday-calendar?from=2026-06-01&amp;until=2026-07-01',
      '/me/holiday-calendar?month=2026-06','/admin/permissions/worker-bindings','/admin/rules/ordinary','/admin/payroll-source','/admin/payroll-item-master'])
      expect(html).toContain('/app/attendance-v2'+path);
    expect(html).toContain('算定元選択済み案件（給与結果未確定）');expect(html).not.toContain('マスター版確認済み案件（給与計算未実施）');
    expect(html).toContain('独立確認待ちの案件');
  });
  it('one authorized own domain does not disclose other links or imply global setting completion',async()=>{
    fake.additional.mockResolvedValue({...none,section11:{...noneSection11,calendarOwnMonth:'2026-06'}});
    const html=await renderEntry();
    expect(html).toContain('/app/attendance-v2/me/holiday-calendar?month=2026-06');
    for(const path of ['/admin/holiday-calendar','/admin/payroll-source','/admin/payroll-item-master','/admin/permissions/worker-bindings','/admin/rules/ordinary','/admin/external-work','/me/external-work'])
      expect(html).not.toContain('/app/attendance-v2'+path);
    expect(html).not.toContain('算定元選択済み案件');
  });
});

describe('second-wave formal candidate entry',()=>{
 it('only a separate admitted receipt opens the fixed formal read route',async()=>{
  vi.resetAllMocks();fake.notFound.mockImplementation(()=>{throw Error('synthetic notFound');});
  fake.entry.mockResolvedValue({kind:'hidden'});fake.reviewWorkspace.mockResolvedValue(null);fake.manualWorkspace.mockResolvedValue(null);
  fake.ordinaryInbox.mockResolvedValue(null);fake.selfActuals.mockResolvedValue(false);fake.monthRevision.mockResolvedValue(null);fake.ownCorrection.mockResolvedValue(false);
  vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','true');
  try{
   fake.additional.mockResolvedValue({...none,section11:{...noneSection11,calculationCandidate:true}});
   const html=await renderEntry();expect(html).toContain('/app/attendance-v2/admin/ordinary-calculation');expect(html).toContain('通常勤務の算定候補');
   fake.additional.mockResolvedValue({...none,section11:{...noneSection11,externalOwnDay:'2026-06-01'}});
   expect(await renderEntry()).not.toContain('/app/attendance-v2/admin/ordinary-calculation');
  }finally{vi.unstubAllEnvs();}
 });
});
