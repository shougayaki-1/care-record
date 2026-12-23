import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readSelfMonthFreshness } from './readSelfMonthFreshness';

export const dynamic = 'force-dynamic';

const pathname = '/app/attendance-v2/me/freshness';
const message = {
  unchanged: '確認中に表示元の変更はありませんでした。',
  changed: '確認中に表示元が更新されました。再読み込みして確認してください。',
  unavailable: '現在、表示元の状態を確認できません。',
} as const;

export default async function SelfAttendanceFreshnessPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const query = await props.searchParams;
  if (Object.keys(query).some(key => key !== 'month')) notFound();
  const result = await readSelfMonthFreshness(query.month, new Date());
  if (!result) notFound();
  const { month, state } = result;

  return (
    <PageLayout>
      <PageBody maxWidth={760}>
        <PageHeader title="勤怠の表示状態" description="自分の勤怠画面が参照する情報の状態を確認します。" />
        <PageSection component="section">
          <Stack spacing={2}>
            <Typography component="h2" variant="subtitle1">対象月：{month.label}</Typography>
            <Alert severity={state === 'unchanged' ? 'info' : 'warning'}>{message[state]}</Alert>
            <Typography variant="body2">実働の承認状況や給与の確定を示すものではありません。</Typography>
            <Stack component="nav" aria-label="表示状態を確認する対象月" direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
              {month.previousMonth && <AppButton href={`${pathname}?month=${month.previousMonth}`} variant="text">前の月</AppButton>}
              {month.nextMonth && <AppButton href={`${pathname}?month=${month.nextMonth}`} variant="text">次の月</AppButton>}
              <AppButton href={pathname} variant="text">今月</AppButton>
            </Stack>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              <AppButton href={`${pathname}?month=${month.month}`} sx={{ minHeight: { xs: 44, sm: 40 } }}>再読み込み</AppButton>
              <AppButton href={`/app/attendance-v2/me?month=${month.month}`} variant="outlined" sx={{ minHeight: { xs: 44, sm: 40 } }}>マイ勤怠を開く</AppButton>
            </Stack>
          </Stack>
        </PageSection>
      </PageBody>
    </PageLayout>
  );
}
