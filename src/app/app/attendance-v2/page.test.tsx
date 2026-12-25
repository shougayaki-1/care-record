import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ThemeProvider } from '@/components/ui/mui';
import theme from '@/theme';
import AttendanceV2EntryPage from './page';

const fake=vi.hoisted(()=>({
  entry:vi.fn(),notFound:vi.fn(()=>{ throw new Error('synthetic notFound'); }),
  reviewWorkspace:vi.fn(),manualWorkspace:vi.fn(),readManualDay:vi.fn(),ordinaryInbox:vi.fn(),selfActuals:vi.fn(),monthRevision:vi.fn(),ownCorrection:vi.fn(),pendingReview:vi.fn(),
}));
const syntheticId=(n:number)=>'21400000-5000-4000-8000-'+String(n).padStart(12,'0');
vi.mock('./admin/closing/monthRevisionEntryWeb',()=>({
  MONTH_REVISION_ENTRY_PATH:'/app/attendance-v2/admin/closing/revisions', readMonthRevisionEntry:fake.monthRevision,
}));
vi.mock('./admin/closing/monthRevisionEntryPorts',()=>({monthRevisionEntryPorts:{}}));
vi.mock('./manualRevisionServer',()=>({readOwnCorrectionEntry:fake.ownCorrection}));
vi.mock('./initial-reviews/workbench/pendingReviewWeb',()=>({pendingReviewPath:'/app/attendance-v2/initial-reviews/workbench',readPendingReviewEntry:fake.pendingReview}));
vi.mock('./initial-reviews/workbench/pendingReviewPorts',()=>({pendingReviewPorts:{}}));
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

async function renderEntry() {
  const element=await AttendanceV2EntryPage();
  return renderToStaticMarkup(<ThemeProvider theme={theme}>{element}</ThemeProvider>);
}

describe('V2 navigation entry render',()=>{
  beforeEach(()=>{
    vi.resetAllMocks();
    fake.notFound.mockImplementation(()=>{ throw new Error('synthetic notFound'); });
    fake.reviewWorkspace.mockResolvedValue(null);
    fake.manualWorkspace.mockResolvedValue(null);
    fake.ordinaryInbox.mockResolvedValue(null);
    fake.selfActuals.mockResolvedValue(false);
    fake.monthRevision.mockResolvedValue(null);
    fake.ownCorrection.mockResolvedValue(false);
    fake.pendingReview.mockResolvedValue(null);
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','true');
  });
  afterEach(()=>vi.unstubAllEnvs());

  it('returns not found without reads when OFF, and hides missing grants',async()=>{
    vi.stubEnv('CARE_RECORD_ATTENDANCE_V2_ENABLED','false');
    await expect(AttendanceV2EntryPage()).rejects.toThrow('synthetic notFound');
    expect(fake.entry).not.toHaveBeenCalled();
    expect(fake.pendingReview).not.toHaveBeenCalled();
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
    fake.pendingReview.mockResolvedValue('2026-06');
    const html=await renderEntry();
    expect(html).toContain('href="/app/attendance-v2/initial-reviews/workbench?month=2026-06"');
    expect(html).not.toContain('href="/app/attendance-v2/initial-reviews"');
    fake.pendingReview.mockResolvedValue(null);
    await expect(AttendanceV2EntryPage()).rejects.toThrow('synthetic notFound');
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
  it('passes the actual unfinished legacy root reads to the month admission before rendering',async()=>{
    let finish:()=>void=()=>{};const legacy=new Promise<void>(resolve=>{finish=resolve;});
    let legacyDone=false;
    fake.entry.mockImplementation(async()=>{await legacy;legacyDone=true;return {kind:'hidden'};});
    fake.pendingReview.mockImplementation(async(_ports,_now,otherRootReads:Promise<unknown>)=>{
      await otherRootReads;expect(legacyDone).toBe(true);return '2026-06';
    });
    const rendered=renderEntry();
    await vi.waitFor(()=>expect(fake.pendingReview).toHaveBeenCalledTimes(1));
    expect(legacyDone).toBe(false);finish();expect(await rendered).toContain('workbench?month=2026-06');
  });
});
