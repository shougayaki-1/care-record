import { ManualWorkDateResults } from '../../ManualWorkDateResults';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, InnerPageHeader, PageBody, PageLayout } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { isManualWorkDate } from '../manual/manualIntervalInput';
import { prepareManualCorrection, readOwnCorrectionEntry } from '../../manualRevisionServer';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };
const root = '/app/attendance-v2/me/corrections';

export default async function OwnCorrectionDatePage({ searchParams }: Readonly<{
  searchParams: Promise<{ workDate?: string | string[] }>;
}>) {
  if (!isAttendanceV2RuntimePermitted() || !await readOwnCorrectionEntry()) notFound();
  const { workDate } = await searchParams;
  const selected = isManualWorkDate(workDate) ? workDate : null;
  const page = selected ? await prepareManualCorrection({ workDate: selected }) : null;
  if (!isAttendanceV2RuntimePermitted() || !await readOwnCorrectionEntry()) notFound();
  return <PageLayout><InnerPageHeader title="自分の勤務の訂正" titleComponent="h1" /><PageBody maxWidth="sm">
    <Stack spacing={2}>
      <Typography>過去に提出した勤務を対象にします。初回勤務の提出とは別の専用権限が必要です。</Typography>
      <ManualWorkDateResults selectedDate={selected ?? ''} action={root} mode="correction" max="9999-12-30">
        {selected && page?.view.workDate === selected
          ? <AppButton href={'/app/attendance-v2/me/manual/' + selected + '/revision'}>{selected} の勤務の訂正を開く</AppButton>
          : workDate !== undefined && <Alert severity="info" role="status">
            {selected ? selected + ' の訂正を現在確認できません。勤務日と担当権限を確認してください。' : '正しい勤務日を入力してください。'}
          </Alert>}
      </ManualWorkDateResults>
      <AppButton href="/app/attendance-v2" variant="text">勤怠・給与に戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
