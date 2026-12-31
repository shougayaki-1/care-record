import { hasStatementSetup, statementSetupPath } from './admin/ordinary-payroll-candidate/settings/statementSetup';
import { readStoppedHistory } from './admin/formal-mode/operationsServer';
import { QueueReadNotice } from './QueueReadNotice';
import { authorityPath, readAuthorityReviews } from './admin/permissions/authority/authority';
import { canReadGroupTotal } from './group-total/readGroupTotal';
import { workflowLinks } from './workflow/access';
import { multiOfficeInbox } from './admin/permissions/multi-office/inbox';
import { punchAdmission } from "./me/punch/punchWeb";
import { notFound } from 'next/navigation';
import { ownComparisonLinks } from './me/ownComparisonLinks';
import { EntryScopes } from './EntryScopes';
import { AppButton, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { MONTH_REVISION_ENTRY_PATH, readMonthRevisionEntry } from './admin/closing/monthRevisionEntryWeb';
import { monthRevisionEntryPorts } from './admin/closing/monthRevisionEntryPorts';
import { closeInboxPath } from './admin/closing/inbox/closeInbox';
import { ordinaryApprovalInboxHandler } from './admin/permissions/ordinary-approval/ordinaryApprovalInboxPorts';
import { ORDINARY_APPROVAL_INBOX_PATH } from './admin/permissions/ordinary-approval/ordinaryApprovalInboxWeb';
import { manualInitialReviewPorts } from './initial-reviews/manualInitialReviewPorts';
import { manualReviewTodayJst, readManualReviewQueue } from './initial-reviews/manualInitialReviewWeb';
import { INITIAL_REVIEW_PATH } from './initial-reviews/reviewPresentation';
import { pendingReviewPath } from './initial-reviews/workbench/pendingReviewWeb';
import { identityTaskInboxPath } from './admin/identity/additional/tasks/identityTaskInbox';
import { officeSourceTaskInboxPath } from './settings/official/tasks/officeSourceTaskInbox';
import { officeGrantDirectoryPath } from './admin/permissions/office/prepare/officeGrantDirectory';
import { officeGrantTaskInboxPath } from './admin/permissions/office/tasks/officeGrantTaskInbox';
import { setupTaskInboxPath } from './admin/setup-tasks/setupTaskInbox';
import { SCHEDULE_WORKBENCH } from './admin/schedules/scheduleWorkbench';
import { ORDINARY_PAYROLL_TASK_PATH } from '@/features/attendance-v2/ordinary-payroll/ordinaryPayrollTasksWeb';
import { readAdditionalRootEntries, type RootTaskPhase } from './rootAdditionalEntryWeb';
import { workerBindingPath } from './admin/permissions/worker-bindings/workerBindingWeb';
import { ORDINARY_RULE_PATH } from './admin/rules/ordinary/ordinaryRuleWeb';
import { HOLIDAY_CALENDAR_WORKBENCH } from './admin/holiday-calendar/holidayCalendarWorkbench';
import { OWN_HOLIDAY_CALENDAR } from './me/holiday-calendar/ownHolidayCalendar';
import { PAYROLL_SOURCE_PATH } from './admin/payroll-source/payrollSourceWeb';
import { PAYROLL_ITEM_MASTER_PATH } from './admin/payroll-item-master/payrollItemMasterWeb';
import { ORDINARY_CALCULATION_PATH } from './admin/ordinary-calculation/OrdinaryCalculationScreen';
import { VISIT_DUTY_ADMIN_PATH,VISIT_DUTY_OWN_PATH } from '@/features/attendance-v2/visit-duty/visitDutyWeb';
import { RULE_HISTORY_PATH } from './admin/rules/ordinary/history/ruleHistoryWeb';
import { ORDINARY_PAYROLL_CANDIDATE_PATH } from './admin/ordinary-payroll-candidate/OrdinaryPayrollCandidateScreen';
import { PAYROLL_VALUE_PATH } from './admin/ordinary-payroll-value/payrollValueWeb';
import { ALLOCATION_CLAIM_PATH } from './allocation-claims/allocationClaimWeb';
import { ALLOCATION_VALUE_POLICY_PATH } from './admin/allocation-value-policy/allocationValueWeb';
import { additionalRootEntryPorts } from './rootAdditionalEntryPorts';
import { readAuthorizedAttendanceV2Entry } from './readAuthorizedEntry';
import { readOwnCorrectionEntry } from './manualRevisionServer';
import { MANUAL_DAY_ENTRY, resolveColdManualDayEntry } from './me/manual/coldManualDayEntry';
import { manualOwnEntryPorts } from './me/manual/manualOwnEntryPorts';
import { readSelfVerifiedActualsEntry } from './me/actuals/selfVerifiedActualsWeb';
import { selfVerifiedActualsPorts } from './me/actuals/selfVerifiedActualsPorts';

import { readWorkWarnings } from './work-limits/read';
import { WorkWarningSummary } from './work-limits/WorkWarnings';

export const dynamic = 'force-dynamic';

const taskPhaseLabels:Readonly<Record<RootTaskPhase,string>>={
  prepare:'準備できる案件',start:'受付できる案件',sign:'署名待ち',review:'独立確認待ち',apply:'反映待ち',
};
function RootTaskPhases({phases}:Readonly<{phases:readonly RootTaskPhase[]}>) {
  if(!phases.length)return null;
  return <Typography variant="body2" color="text.secondary">
    現在の担当一覧（先頭ページ）の処理段階：{phases.map(phase=>taskPhaseLabels[phase]).join('／')}
  </Typography>;
}
type DecisionPhases=Readonly<{propose:boolean;confirm:boolean;selected?:boolean}>;
function hasDecision(v:DecisionPhases){return v.propose||v.confirm||v.selected===true;}
function DecisionStageText({state,selectedLabel}:Readonly<{state:DecisionPhases;selectedLabel?:string}>){
  const labels=[state.propose?'提案できる案件':null,state.confirm?'独立確認待ちの案件':null,state.selected===true?selectedLabel:null].filter(Boolean);
  return labels.length?<Typography variant="body2" color="text.secondary">
    現在の担当一覧（先頭ページ）で確認した段階：{labels.join('／')}
  </Typography>:null;
}
export default async function AttendanceV2EntryPage() {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const history = await readStoppedHistory().catch(() => null);
  if (!isAttendanceV2RuntimePermitted()) notFound();
  if (history) return <PageLayout><PageBody maxWidth={760}>
    <PageHeader title="自分の月締め履歴" description="勤怠V2は通常停止中です。停止前に締めた月の履歴だけを表示しています。" />
    <PageSection><Stack spacing={1}>
      {history.data.map(row => <Typography key={row.month}>
        {row.month.slice(0, 7)}　{row.reopened ? '締め解除済み' : '締め記録あり'}
      </Typography>)}
    </Stack></PageSection>
  </PageBody></PageLayout>;
  const legacyReads = Promise.all([
    readAuthorizedAttendanceV2Entry(),
    readManualReviewQueue(manualReviewTodayJst(), manualInitialReviewPorts),
    resolveColdManualDayEntry(undefined, manualOwnEntryPorts),
    ordinaryApprovalInboxHandler.read(),
    readSelfVerifiedActualsEntry(selfVerifiedActualsPorts),
    readMonthRevisionEntry(monthRevisionEntryPorts),
    readOwnCorrectionEntry(),
  ]);
  const additional=await readAdditionalRootEntries(additionalRootEntryPorts,legacyReads.then(()=>undefined,()=>undefined));
  const [entry, manualReview, manualDay, ordinaryApproval, selfActuals, revisionMonth, ownCorrection]=await legacyReads;
  const {identity,setup,officeSource,officePrepare,officeGrant,taskPhases,scheduleDay,pendingMonth:pendingReviewMonth,payrollMonth,section11}=additional;
  const hasSource=hasDecision(section11.payrollSource),hasItem=hasDecision(section11.payrollItemMaster),hasRule=hasDecision(section11.ordinaryRule);
  const newPrep=Boolean(section11.workerBinding.length||hasRule||section11.calendarRange||hasSource||hasItem||section11.ordinaryRuleHistory||hasDecision(section11.payrollValueEvidence));
  const newOwn=Boolean(section11.externalOwnDay||section11.calendarOwnMonth||section11.visitDutyOwnDay);
  const reviews = await multiOfficeInbox().catch(() => null);
  const assignments = await workflowLinks().catch(() => null);
  const warnings = await readWorkWarnings().catch(() => []);
  const newReview=Boolean(warnings.length || assignments||reviews||section11.externalAdminDay||section11.calculationCandidate||section11.visitDutyAdminDay||section11.payrollCandidate||section11.assignedClose);
  const [groupTotal, authority, salarySetup] = await Promise.all([
    canReadGroupTotal(),
    readAuthorityReviews().then(r => !!r?.items.length).catch(() => false),
    hasStatementSetup(),
  ]);
  const canOpenInitialReview = manualReview.state !== 'denied';
  if (!isAttendanceV2RuntimePermitted() || (entry.kind === 'hidden' && !groupTotal && !authority && !salarySetup && !canOpenInitialReview && manualDay.state !== 'choose' && !ordinaryApproval && !selfActuals && !revisionMonth && !ownCorrection && !pendingReviewMonth && !identity && !setup && !officeSource && !officePrepare && !officeGrant && !scheduleDay && !payrollMonth && !newPrep && !newOwn && !newReview && !section11.allocationClaims && !section11.allocationValuePolicies)) notFound();

  // Display only independently admitted routes. A missing/hidden entry is
  // not proof of incomplete setup or permission to reveal a held result.
  const canPunch = entry.kind === 'available' && entry.selfCurrent && await punchAdmission().catch(() => null);
  const notices = entry.kind === 'available' && entry.selfCurrent ? await ownComparisonLinks().catch(() => null) : null;
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const ownStage=(entry.kind==='available'&&(entry.selfCurrent||entry.selfComparison))||selfActuals||manualDay.state==='choose'||ownCorrection||newOwn;
  const preparationStage=Boolean(salarySetup||authority||ordinaryApproval||identity||setup||officeSource||officePrepare||officeGrant||scheduleDay||newPrep);
  const reviewStage=Boolean(assignments||reviews||revisionMonth||pendingReviewMonth||canOpenInitialReview||section11.externalAdminDay||section11.visitDutyAdminDay||section11.assignedClose);
  const calculationStage=Boolean(groupTotal||section11.calculationCandidate||section11.payrollCandidate||payrollMonth);
  const comparisonStage=entry.kind==='available'&&entry.settings!=='unavailable';
  return (
    <PageLayout>
      <PageBody maxWidth={760}>
        <PageHeader title="勤怠V2" description="現在選択している作業先で確認できた担当権限に応じ、目的別の入口を表示します。表示されない業務の状態や権限はここでは判断できません。" />
        {/* Do not create a role-specific stage or imply a held queue exists. This home was independently admitted above. */}
        {(!assignments || !reviews) && <QueueReadNotice />}
        <WorkWarningSummary rows={warnings} />
        <EntryScopes stages={[
          ownStage ? { title: '本人の勤怠', description: manualDay.state === 'choose' && ownCorrection
            ? '初めて提出する日は「自分の勤務入力」、提出済みの勤務を直す日は「自分の勤怠の訂正」を選んでください。'
            : '自分の勤務について、確認したい内容に合う入口を選んでください。', content: <>
          {entry.kind === 'available' && entry.selfCurrent && (
            <PageSection component="section">
              {notices}
              <Typography component="h3" variant="subtitle1">自分の勤怠・申請</Typography>
              <Typography color="text.secondary" variant="body2" mb={1.5}>勤務予定や申請の状況を確認する画面です。確認済みの実働は表示していません。</Typography>
              <Stack component="nav" aria-label="自分の勤怠"
                spacing={1} direction={{ xs:'column', sm:'row' }} useFlexGap sx={{ flexWrap: 'wrap' }}>
                {canPunch && <AppButton href="/app/attendance-v2/me/punch">自分の打刻を開く</AppButton>}
                <AppButton href="/app/attendance-v2/me" sx={{ minHeight:{ xs:44,sm:40 } }}>自分の勤怠・申請を開く</AppButton>
                <AppButton href="/app/attendance-v2/me/freshness" variant="outlined"
                  sx={{ minHeight:{ xs:44,sm:40 } }}>勤怠の表示状態を確認する</AppButton>
              </Stack>
            </PageSection>
          )}
          {selfActuals && (
            <PageSection component="section">
              <Typography component="h3" variant="subtitle1">自分の実働</Typography>
              <Typography color="text.secondary">承認済みの実働と、承認待ちや確認できない日を月別に確認します。</Typography>
              <AppButton href="/app/attendance-v2/me/actuals" sx={{ minHeight:{ xs:44,sm:40 } }}>自分の実働を確認</AppButton>
            </PageSection>
          )}
          {manualDay.state === 'choose' && (
            <PageSection component="section">
              <Typography component="h3" variant="subtitle1">自分の勤務入力</Typography>
              <Typography color="text.secondary">対象日を選び、勤務を手入力するか提出状況を確認できます。</Typography>
              <AppButton href={MANUAL_DAY_ENTRY} sx={{ minHeight:{ xs:44,sm:40 } }}>自分の勤務入力を開く</AppButton>
              <AppButton variant="text" href="/app/attendance-v2/duty-orders">自己承認の事前指定を確認</AppButton>
            </PageSection>
          )}
          {ownCorrection && (
            <PageSection component="section">
              <Typography component="h3" variant="subtitle1">自分の勤怠の訂正</Typography>
              <Typography color="text.secondary" variant="body2" mb={1.5}>既に提出した勤務の訂正を、専用権限の範囲で確認します。</Typography>
              <AppButton href="/app/attendance-v2/me/corrections" sx={{ minHeight:{ xs:44,sm:40 } }}>自分の勤怠の訂正を確認</AppButton>
            </PageSection>
          )}
          {section11.calendarOwnMonth&&<PageSection component="section">
            <Typography component="h3" variant="subtitle1">自分の個人休日暦</Typography>
            <Typography color="text.secondary">人間による確定内容と確認できない日を、許可された範囲で確認します。</Typography>
            <AppButton href={OWN_HOLIDAY_CALENDAR+'?month='+section11.calendarOwnMonth} sx={{ minHeight:{ xs:44,sm:40 } }}>自分の休日暦を確認</AppButton>
          </PageSection>}
          {section11.externalOwnDay&&<PageSection component="section">
            <Typography component="h3" variant="subtitle1">自分の外部雇用勤務の申告</Typography>
            <Typography color="text.secondary">現在の閲覧権限で申告状況を確認します。申告と使用者確認は別の工程です。</Typography>
            <AppButton href={'/app/attendance-v2/me/external-work?date='+section11.externalOwnDay} sx={{ minHeight:{ xs:44,sm:40 } }}>外部勤務の申告状況を確認</AppButton>
          </PageSection>}
          {section11.visitDutyOwnDay&&<PageSection component="section">
            <Typography component="h3" variant="subtitle1">自分の訪問日の勤務申告</Typography>
            <Typography color="text.secondary">提供記録を参照し、働いた時間と休憩などを自分で確認・申告します。</Typography>
            <AppButton href={VISIT_DUTY_OWN_PATH+'?date='+section11.visitDutyOwnDay} sx={{ minHeight:{ xs:44,sm:40 } }}>訪問日の勤務申告を開く</AppButton>
          </PageSection>}
          {entry.kind === 'available' && entry.selfComparison && (
            <PageSection component="section">
              <Typography component="h3" variant="subtitle1">本人向けの勤怠比較</Typography>
              <Typography color="text.secondary" variant="body2">比較結果の表示はまだ利用できません。</Typography>
            </PageSection>
          )}
          </> } : null,
          reviewStage ? { title: '審査・締め', description: '審査担当の方は、対象の日付と案件を確認してから操作してください。審査と確定は別の処理です。', content: <>
          {assignments}
          {reviews}
          {section11.assignedClose && (
            <PageSection component="section">
              <Typography component="h3" variant="subtitle1">非勤務・初回月締めの担当確認票</Typography>
              <Typography color="text.secondary" variant="body2" mb={1.5}>発行済みの確認票を期限内に開き、根拠と対象を確認します。</Typography>
              <AppButton href={closeInboxPath} sx={{ minHeight:{ xs:44,sm:40 } }}>担当の確認票を開く</AppButton>
            </PageSection>
          )}
          {revisionMonth && (
            <PageSection component="section">
              <Typography component="h3" variant="subtitle1">勤怠の締め解除・締め直し</Typography>
              <Typography color="text.secondary" variant="body2" mb={1.5}>専用権限のある月の担当案件を確認します。</Typography>
              <AppButton href={`${MONTH_REVISION_ENTRY_PATH}?month=${revisionMonth}`} sx={{ minHeight:{ xs:44,sm:40 } }}>締め解除・締め直しを確認</AppButton>
            </PageSection>
          )}
          {pendingReviewMonth && (
            <PageSection component="section">
              <Typography component="h3" variant="subtitle1">対応待ちの本人提出・訂正</Typography>
              <Typography color="text.secondary" variant="body2" mb={1.5}>過去の勤務日も含め、現在の権限で審査できる担当案件を確認します。</Typography>
              <AppButton href={pendingReviewPath + '?month=' + pendingReviewMonth} sx={{ minHeight:{ xs:44,sm:40 } }}>未審査の担当案件を探す</AppButton>
            </PageSection>
          )}
          {section11.externalAdminDay&&<PageSection component="section">
            <Typography component="h3" variant="subtitle1">外部雇用勤務の使用者確認</Typography>
            <Typography color="text.secondary">他の職員の申告について、現在の専用確認権限で担当日を開きます。外部使用者との直接連携はしません。</Typography>
            <AppButton href={'/app/attendance-v2/admin/external-work?date='+section11.externalAdminDay} sx={{ minHeight:{ xs:44,sm:40 } }}>外部勤務の担当確認を開く</AppButton>
          </PageSection>}
          {section11.visitDutyAdminDay&&<PageSection component="section">
            <Typography component="h3" variant="subtitle1">訪問日の勤務申告の独立確認</Typography>
            <Typography color="text.secondary">申告と提供記録の根拠を照合し、担当する申告だけを確認します。</Typography>
            <AppButton href={VISIT_DUTY_ADMIN_PATH+'?date='+section11.visitDutyAdminDay} sx={{ minHeight:{ xs:44,sm:40 } }}>訪問日の担当申告を開く</AppButton>
          </PageSection>}
          {canOpenInitialReview && (
            <PageSection component="section">
              <Typography component="h3" variant="subtitle1">日別の本人提出の確認・審査</Typography>
              <Typography color="text.secondary" variant="body2" mb={1.5}>勤務日を指定して、担当範囲の本人提出を確認します。</Typography>
              <AppButton href={INITIAL_REVIEW_PATH} sx={{ minHeight:{ xs:44,sm:40 } }}>日別の提出確認・審査を開く</AppButton>
              <AppButton variant="text" href="/app/attendance-v2/duty-orders">事前決裁・一次承認を確認</AppButton>
            </PageSection>
          )}
          </> } : null,
          calculationStage ? { title: '算定根拠・給与の検証', description: '通常勤務の時間算定、支給額候補、給与契約の検証はそれぞれ別の確認です。ここでは給与の確定・出力・支払は行いません。', content: <>
          {section11.calculationCandidate&&<PageSection component="section">
            <Typography component="h3" variant="subtitle1">通常勤務の算定候補</Typography>
            <Typography color="text.secondary">現在の専用閲覧権限で確認できる締め版の算定根拠を開きます。正式な給与確定・支払、仮条件の比較とは別です。</Typography>
            <AppButton href={ORDINARY_CALCULATION_PATH} sx={{ minHeight:{ xs:44,sm:40 } }}>通常勤務の算定候補を確認</AppButton>
          </PageSection>}
          {section11.payrollCandidate&&<PageSection component="section">
            <Typography component="h3" variant="subtitle1">通常勤務の支給額候補</Typography>
            <Typography color="text.secondary">給与契約ごとの候補と不足の内訳を、専用閲覧権限の範囲で確認します。給与確定・出力・支払は行いません。</Typography>
            <AppButton href={ORDINARY_PAYROLL_CANDIDATE_PATH} sx={{ minHeight:{ xs:44,sm:40 } }}>支給額候補を開く</AppButton>
          </PageSection>}
          {groupTotal && <PageSection component="section">
            <AppButton href="/app/attendance-v2/group-total" sx={{ minHeight: 44 }}>公開された労働時間の集計を照会</AppButton>
          </PageSection>}
          {payrollMonth && (
            <PageSection component="section">
              <Typography component="h3" variant="subtitle1">通常勤務の給与検証</Typography>
              <Typography color="text.secondary">現在の担当案件を確認します。正式給与や支払処理ではありません。</Typography>
              <AppButton href={`${ORDINARY_PAYROLL_TASK_PATH}?month=${payrollMonth}`} sx={{ minHeight:{ xs:44,sm:40 } }}>給与検証の担当案件を開く</AppButton>
            </PageSection>
          )}
          </> } : null,
          section11.allocationClaims ? { title: '訪問・距離・実費の根拠', description: '現在の専用権限の範囲で本人提出、独立確認または確認済み根拠を開きます。給与額の確定・支払とは別です。', content: <>
            <PageSection component="section">
              <AppButton href={ALLOCATION_CLAIM_PATH} sx={{ minHeight:{ xs:44,sm:40 } }}>訪問・距離・実費の担当案件を開く</AppButton>
            </PageSection>
          </> } : null,
          preparationStage ? { title: '設定・勤務の準備', description: '設定担当の方は、作業先と対象期間を確認してから、担当する設定や予定を開いてください。入口の表示だけでは設定完了や確定を意味しません。', content: <>
          {salarySetup && <PageSection component="section">
            <AppButton href={statementSetupPath} sx={{ minHeight: 44 }}>給与契約と初回期間を確認</AppButton>
          </PageSection>}
          {authority && <PageSection component="section">
            <AppButton href={authorityPath} sx={{ minHeight: 44 }}>権限委任と責任者の管理</AppButton>
          </PageSection>}
          {ordinaryApproval && (
            <PageSection component="section">
              <Typography component="h3" variant="subtitle1">勤怠の権限・設定の確認</Typography>
              <Typography color="text.secondary" variant="body2" mb={1.5}>受け付け、独立確認、反映の担当案件を開きます。</Typography>
              <AppButton href={ORDINARY_APPROVAL_INBOX_PATH} sx={{ minHeight:{ xs:44,sm:40 } }}>担当案件を開く</AppButton>
            </PageSection>
          )}
          {identity && (
            <PageSection component="section">
              <Typography component="h3" variant="subtitle1">勤怠の本人・雇用関係の設定</Typography>
              <Typography color="text.secondary">現在ご自身が担当する本人・雇用関係の確認を開きます。</Typography>
              <RootTaskPhases phases={taskPhases.identity}/>
              <AppButton href={identityTaskInboxPath} sx={{ minHeight:{ xs:44,sm:40 } }}>本人・雇用関係の担当案件を開く</AppButton>
            </PageSection>
          )}
          {(setup || officeSource || officePrepare || officeGrant) && (
            <PageSection component="section">
              <Typography component="h3" variant="subtitle1">勤怠・給与の設定担当案件</Typography>
              <Typography color="text.secondary">現在の担当権限で確認できる設定案件を開きます。処理段階は担当一覧の先頭ページで確認した範囲です。全体の適用済み状態を示すものではありません。</Typography>
              <Stack component="nav" aria-label="設定の担当業務" spacing={1} direction={{ xs:'column',sm:'row' }} useFlexGap sx={{ flexWrap:'wrap' }}>
                {setup && <Stack spacing={0.5}><RootTaskPhases phases={taskPhases.setup}/>
                  <AppButton href={setupTaskInboxPath} sx={{ minHeight:{ xs:44,sm:40 } }}>設定の担当案件を開く</AppButton>
                </Stack>}
                {officeSource && <Stack spacing={0.5}><RootTaskPhases phases={taskPhases.officeSource}/>
                  <AppButton href={officeSourceTaskInboxPath} sx={{ minHeight:{ xs:44,sm:40 } }}>勤務実績の出典設定を確認</AppButton>
                </Stack>}
                {officePrepare && <Stack spacing={0.5}><Typography variant="body2" color="text.secondary">申請を準備できる対象があります。権限の付与は別の処理です。</Typography>
                  <AppButton href={officeGrantDirectoryPath} sx={{ minHeight:{ xs:44,sm:40 } }}>事業所設定権限の申請を準備</AppButton>
                </Stack>}
                {officeGrant && <Stack spacing={0.5}><RootTaskPhases phases={taskPhases.officeGrant}/>
                  <AppButton href={officeGrantTaskInboxPath} sx={{ minHeight:{ xs:44,sm:40 } }}>事業所設定権限の確認・反映案件</AppButton>
                </Stack>}
              </Stack>
            </PageSection>
          )}
          {section11.workerBinding.length>0&&<PageSection component="section">
            <Typography component="h3" variant="subtitle1">職員・雇用の範囲の登録と停止</Typography>
            <Typography color="text.secondary">確認済みの根拠に基づく担当案件です。範囲の登録だけで勤怠・給与等の利用権限は付与されません。</Typography>
            <RootTaskPhases phases={section11.workerBinding}/>
            <AppButton href={workerBindingPath} sx={{ minHeight:{ xs:44,sm:40 } }}>職員範囲の担当案件を開く</AppButton>
          </PageSection>}
          {hasRule&&<PageSection component="section">
            <Typography component="h3" variant="subtitle1">通常勤務規則版の提案・確認</Typography>
            <Typography color="text.secondary">確認済み保護根拠に基づく案件だけを開きます。確認は給与の確定を意味しません。</Typography>
            <DecisionStageText state={section11.ordinaryRule}/>
            <AppButton href={ORDINARY_RULE_PATH} sx={{ minHeight:{ xs:44,sm:40 } }}>勤務規則の担当案件を開く</AppButton>
          </PageSection>}
          {section11.ordinaryRuleHistory&&<PageSection component="section">
            <Typography component="h3" variant="subtitle1">確定済み勤務規則の確認履歴</Typography>
            <Typography color="text.secondary">現在の専用閲覧権限の範囲で、採用している版と過去の確定根拠を確認します。</Typography>
            <AppButton href={RULE_HISTORY_PATH} sx={{ minHeight:{ xs:44,sm:40 } }}>勤務規則版の履歴を開く</AppButton>
          </PageSection>}
          {section11.calendarRange&&<PageSection component="section">
            <Typography component="h3" variant="subtitle1">個人休日暦の管理</Typography>
            <Typography color="text.secondary">個人別の休日暦の提案・独立確認を、許可された期間の担当範囲で開きます。</Typography>
            <AppButton href={HOLIDAY_CALENDAR_WORKBENCH+'?from='+section11.calendarRange.from+'&until='+section11.calendarRange.until} sx={{ minHeight:{ xs:44,sm:40 } }}>休日暦を管理する</AppButton>
          </PageSection>}
          {hasSource&&<PageSection component="section">
            <Typography component="h3" variant="subtitle1">給与契約の算定元選択</Typography>
            <Typography color="text.secondary">正式算定元を選択する担当案件です。給与結果の確定や支払は別の工程です。</Typography>
            <DecisionStageText state={section11.payrollSource} selectedLabel="算定元選択済み案件（給与結果未確定）"/>
            <AppButton href={PAYROLL_SOURCE_PATH} sx={{ minHeight:{ xs:44,sm:40 } }}>算定元選択の担当案件を開く</AppButton>
          </PageSection>}
          {hasItem&&<PageSection component="section">
            <Typography component="h3" variant="subtitle1">給与契約の支給項目マスター</Typography>
            <Typography color="text.secondary">支給項目と規程の担当案件を開きます。金額の決定や丸めの実行は別の工程です。</Typography>
            <DecisionStageText state={section11.payrollItemMaster} selectedLabel="マスター版確認済み案件（給与計算未実施）"/>
            <AppButton href={PAYROLL_ITEM_MASTER_PATH} sx={{ minHeight:{ xs:44,sm:40 } }}>支給項目の担当案件を開く</AppButton>
          </PageSection>}
          {hasDecision(section11.payrollValueEvidence)&&<PageSection component="section">
            <Typography component="h3" variant="subtitle1">給与候補の金額根拠の確認</Typography>
            <Typography color="text.secondary">登録済みの保護資料を基に、時給・割増・支給項目の根拠を担当者が確認します。給与の確定ではありません。</Typography>
            <DecisionStageText state={section11.payrollValueEvidence} selectedLabel="金額根拠の独立確認済み（給与結果未確定）"/>
            <AppButton href={PAYROLL_VALUE_PATH} sx={{ minHeight:{ xs:44,sm:40 } }}>金額根拠の担当案件を開く</AppButton>
          </PageSection>}
          {scheduleDay && (
            <PageSection component="section">
              <Typography component="h3" variant="subtitle1">勤怠の勤務予定の提案・確定</Typography>
              <Typography color="text.secondary">勤怠の根拠となる勤務予定を、現在の担当権限で確認します。日々のシフト管理とは別です。</Typography>
              <AppButton href={`${SCHEDULE_WORKBENCH}?day=${scheduleDay}`} sx={{ minHeight:{ xs:44,sm:40 } }}>勤務予定を管理する</AppButton>
            </PageSection>
          )}
          </> } : null,
          section11.allocationValuePolicies ? { title: '変動項目の単価・実費規程', description: '現在の変動項目専用保護原本と担当権限の範囲で根拠を提案・独立確認します。給与・支払の確定ではありません。', content: <>
            <PageSection component="section">
              <AppButton href={ALLOCATION_VALUE_POLICY_PATH} sx={{ minHeight:{ xs:44,sm:40 } }}>変動項目の単価根拠を開く</AppButton>
            </PageSection>
          </> } : null,
          comparisonStage ? { title: '設定の比較', description: '読み取り専用の比較です。確認できない項目があっても、独立した他の入口の可否を示すものではありません。', content: <>
          {entry.kind === 'available' && entry.settings === 'available' && (
            <PageSection component="section">
              <Typography component="h3" variant="subtitle1">設定照会（比較用）</Typography>
              <Typography color="text.secondary" variant="body2" mb={1.5}>指定した日付の設定候補と適用元を確認します。設定は変更しません。</Typography>
              <AppButton href="/app/attendance-v2/settings" sx={{ minHeight:{ xs:44,sm:40 } }}>設定照会を開く</AppButton>
            </PageSection>
          )}
          {entry.kind === 'available' && entry.settings === 'held' && (
            <PageSection component="section">
              <Typography component="h3" variant="subtitle1">設定照会（比較用）</Typography>
              <Typography color="text.secondary" variant="body2" role="status">表示対象を確定できないため、設定は表示していません。これは設定照会だけの保留表示です。</Typography>
              <AppButton href="/app/attendance-v2" variant="text" sx={{ minHeight:{ xs:44,sm:40 } }}>表示を再確認する</AppButton>
            </PageSection>
          )}
          </> } : null,
        ]} />
      </PageBody>
    </PageLayout>
  );
}
