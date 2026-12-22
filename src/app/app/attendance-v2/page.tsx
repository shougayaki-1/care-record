import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readAuthorizedAttendanceV2Entry } from './readAuthorizedEntry';

export const dynamic = 'force-dynamic';

export default async function AttendanceV2EntryPage() {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const entry = await readAuthorizedAttendanceV2Entry();
  if (!isAttendanceV2RuntimePermitted() || entry.kind === 'hidden') notFound();

  return (
    <PageLayout>
      <PageBody maxWidth={760}>
        <PageHeader title="勤怠V2" description="現在の作業先で確認できる機能を表示しています。" />
        <Stack spacing={2}>
          {entry.selfCurrent && (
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
          {entry.settings === 'available' && (
            <PageSection component="section">
              <Typography component="h2" variant="subtitle1">設定照会（比較用）</Typography>
              <Typography color="text.secondary" variant="body2" mb={1.5}>指定した日付の設定候補と適用元を確認します。設定は変更しません。</Typography>
              <AppButton href="/app/attendance-v2/settings" sx={{ minHeight:{ xs:44,sm:40 } }}>設定照会を開く</AppButton>
            </PageSection>
          )}
          {entry.settings === 'held' && (
            <PageSection component="section">
              <Typography component="h2" variant="subtitle1">設定照会（比較用）</Typography>
              <Typography color="text.secondary" variant="body2">表示対象を確定できないため、設定は表示していません。</Typography>
            </PageSection>
          )}
          {entry.selfComparison && (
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
