import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { MONTH_REVISION_ENTRY_PATH, readMonthRevisionEntry } from './admin/closing/monthRevisionEntryWeb';
import { monthRevisionEntryPorts } from './admin/closing/monthRevisionEntryPorts';
import { ordinaryApprovalInboxHandler } from './admin/permissions/ordinary-approval/ordinaryApprovalInboxPorts';
import { ORDINARY_APPROVAL_INBOX_PATH } from './admin/permissions/ordinary-approval/ordinaryApprovalInboxWeb';
import { manualInitialReviewPorts } from './initial-reviews/manualInitialReviewPorts';
import { manualReviewTodayJst, readManualReviewQueue } from './initial-reviews/manualInitialReviewWeb';
import { INITIAL_REVIEW_PATH } from './initial-reviews/reviewPresentation';
import { pendingReviewPath, readPendingReviewEntry } from './initial-reviews/workbench/pendingReviewWeb';
import { pendingReviewPorts } from './initial-reviews/workbench/pendingReviewPorts';
import { readAuthorizedAttendanceV2Entry } from './readAuthorizedEntry';
import { readOwnCorrectionEntry } from './manualRevisionServer';
import { MANUAL_DAY_ENTRY, resolveColdManualDayEntry } from './me/manual/coldManualDayEntry';
import { manualOwnEntryPorts } from './me/manual/manualOwnEntryPorts';
import { readSelfVerifiedActualsEntry } from './me/actuals/selfVerifiedActualsWeb';
import { selfVerifiedActualsPorts } from './me/actuals/selfVerifiedActualsPorts';

export const dynamic = 'force-dynamic';

export default async function AttendanceV2EntryPage() {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const legacyReads = Promise.all([
    readAuthorizedAttendanceV2Entry(),
    readManualReviewQueue(manualReviewTodayJst(), manualInitialReviewPorts),
    resolveColdManualDayEntry(undefined, manualOwnEntryPorts),
    ordinaryApprovalInboxHandler.read(),
    readSelfVerifiedActualsEntry(selfVerifiedActualsPorts),
    readMonthRevisionEntry(monthRevisionEntryPorts),
    readOwnCorrectionEntry(),
  ]);
  const pendingReviewMonth=await readPendingReviewEntry(pendingReviewPorts,undefined,legacyReads.then(()=>undefined,()=>undefined));
  const [entry, manualReview, manualDay, ordinaryApproval, selfActuals, revisionMonth, ownCorrection]=await legacyReads;
  const canOpenInitialReview = manualReview.state !== 'denied';
  if (!isAttendanceV2RuntimePermitted() || (entry.kind === 'hidden' && !canOpenInitialReview && manualDay.state !== 'choose' && !ordinaryApproval && !selfActuals && !revisionMonth && !ownCorrection && !pendingReviewMonth)) notFound();

  return (
    <PageLayout>
      <PageBody maxWidth={760}>
        <PageHeader title="勤怠V2" description="現在の作業先で確認できる機能を表示しています。" />
        <Stack spacing={2}>
          {entry.kind === 'available' && entry.selfCurrent && (
            <PageSection component="section">
              <Typography component="h2" variant="subtitle1">自分の勤怠・申請</Typography>
              <Typography color="text.secondary" variant="body2" mb={1.5}>勤務予定や申請の状況を確認する画面です。確認済みの実働は表示していません。</Typography>
              <Stack component="nav" aria-label="自分の勤怠"
                spacing={1} direction={{ xs:'column', sm:'row' }} useFlexGap sx={{ flexWrap: 'wrap' }}>
                <AppButton href="/app/attendance-v2/me" sx={{ minHeight:{ xs:44,sm:40 } }}>自分の勤怠・申請を開く</AppButton>
                <AppButton href="/app/attendance-v2/me/freshness" variant="outlined"
                  sx={{ minHeight:{ xs:44,sm:40 } }}>勤怠の表示状態を確認する</AppButton>
              </Stack>
            </PageSection>
          )}
          {selfActuals && (
            <PageSection component="section">
              <Typography component="h2" variant="subtitle1">自分の実働</Typography>
              <Typography color="text.secondary">承認済みの実働と、承認待ちや確認できない日を月別に確認します。</Typography>
              <AppButton href="/app/attendance-v2/me/actuals" sx={{ minHeight:{ xs:44,sm:40 } }}>自分の実働を確認</AppButton>
            </PageSection>
          )}
          {manualDay.state === 'choose' && (
            <PageSection component="section">
              <Typography component="h2" variant="subtitle1">自分の勤務入力</Typography>
              <Typography color="text.secondary">対象日を選び、勤務を手入力するか提出状況を確認できます。</Typography>
              <AppButton href={MANUAL_DAY_ENTRY} sx={{ minHeight:{ xs:44,sm:40 } }}>自分の勤務入力を開く</AppButton>
            </PageSection>
          )}
          {ownCorrection && (
            <PageSection component="section">
              <Typography component="h2" variant="subtitle1">自分の勤怠の訂正</Typography>
              <Typography color="text.secondary" variant="body2" mb={1.5}>既に提出した勤務の訂正を、専用権限の範囲で確認します。</Typography>
              <AppButton href="/app/attendance-v2/me/corrections" sx={{ minHeight:{ xs:44,sm:40 } }}>自分の勤怠の訂正を確認</AppButton>
            </PageSection>
          )}
          {ordinaryApproval && (
            <PageSection component="section">
              <Typography component="h2" variant="subtitle1">勤怠の権限・設定の確認</Typography>
              <Typography color="text.secondary" variant="body2" mb={1.5}>受け付け、独立確認、反映の担当案件を開きます。</Typography>
              <AppButton href={ORDINARY_APPROVAL_INBOX_PATH} sx={{ minHeight:{ xs:44,sm:40 } }}>担当案件を開く</AppButton>
            </PageSection>
          )}
          {revisionMonth && (
            <PageSection component="section">
              <Typography component="h2" variant="subtitle1">勤怠の締め解除・締め直し</Typography>
              <Typography color="text.secondary" variant="body2" mb={1.5}>専用権限のある月の担当案件を確認します。</Typography>
              <AppButton href={`${MONTH_REVISION_ENTRY_PATH}?month=${revisionMonth}`} sx={{ minHeight:{ xs:44,sm:40 } }}>締め解除・締め直しを確認</AppButton>
            </PageSection>
          )}
          {pendingReviewMonth && (
            <PageSection component="section">
              <Typography component="h2" variant="subtitle1">本人提出・訂正の担当案件</Typography>
              <Typography color="text.secondary" variant="body2" mb={1.5}>過去の勤務日も含め、現在の権限で審査できる担当案件を確認します。</Typography>
              <AppButton href={pendingReviewPath + '?month=' + pendingReviewMonth} sx={{ minHeight:{ xs:44,sm:40 } }}>審査の担当案件を探す</AppButton>
            </PageSection>
          )}
          {canOpenInitialReview && (
            <PageSection component="section">
              <Typography component="h2" variant="subtitle1">本人提出の審査</Typography>
              <Typography color="text.secondary" variant="body2" mb={1.5}>勤務日を指定して、担当範囲の本人提出を確認します。</Typography>
              <AppButton href={INITIAL_REVIEW_PATH} sx={{ minHeight:{ xs:44,sm:40 } }}>本人提出の審査を開く</AppButton>
            </PageSection>
          )}
          {entry.kind === 'available' && entry.settings === 'available' && (
            <PageSection component="section">
              <Typography component="h2" variant="subtitle1">設定照会（比較用）</Typography>
              <Typography color="text.secondary" variant="body2" mb={1.5}>指定した日付の設定候補と適用元を確認します。設定は変更しません。</Typography>
              <AppButton href="/app/attendance-v2/settings" sx={{ minHeight:{ xs:44,sm:40 } }}>設定照会を開く</AppButton>
            </PageSection>
          )}
          {entry.kind === 'available' && entry.settings === 'held' && (
            <PageSection component="section">
              <Typography component="h2" variant="subtitle1">設定照会（比較用）</Typography>
              <Typography color="text.secondary" variant="body2">表示対象を確定できないため、設定は表示していません。</Typography>
            </PageSection>
          )}
          {entry.kind === 'available' && entry.selfComparison && (
            <PageSection component="section">
              <Typography component="h2" variant="subtitle1">本人向けの勤怠比較</Typography>
              <Typography color="text.secondary" variant="body2">比較結果の表示はまだ利用できません。</Typography>
            </PageSection>
          )}
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
