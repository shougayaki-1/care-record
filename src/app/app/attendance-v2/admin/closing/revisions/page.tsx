import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readSelfAttendanceActiveWorkspace } from '../../../me/readSelfAttendanceWorkspace';
import { recloseMonth } from '../../../manualRevisionContract';
import { prepareResealQueue, requestAttendanceReseal } from '../../../manualRevisionServer';
import { ResealPreparation } from './MonthRevisionForms';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };
const root = '/app/attendance-v2/admin/closing/revisions';
function previousJstMonth() {
  const date = new Date(Date.now() + 9 * 3600 * 1000);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
}
export default async function AttendanceResealQueue({ searchParams }: Readonly<{
  searchParams: Promise<{ month?: string | string[] }>;
}>) {
  if (!isAttendanceV2RuntimePermitted() || !await readSelfAttendanceActiveWorkspace()) notFound();
  const { month } = await searchParams;
  const fallback = previousJstMonth();
  const parsed = recloseMonth.safeParse(month ?? fallback);
  const queue = parsed.success && parsed.data.slice(0, 7) <= fallback ? await prepareResealQueue(parsed.data) : null;
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const selected = parsed.success ? parsed.data.slice(0, 7) : fallback;
  const href = `${root}?month=${selected}`;
  return <PageLayout><InnerPageHeader title="勤怠の締め解除・締め直し" titleComponent="h1" /><PageBody maxWidth="sm">
    <Stack spacing={2}>
      <Typography>締めた月の勤務1日分が訂正承認された場合に使います。複数日の訂正や未確認の日がある月はここから締め直せません。給与・請求の締めは変更しません。</Typography>
      <Stack component="form" action={root} method="get" direction={{ xs: 'column', sm: 'row' }} spacing={1}>
        <AppTextField name="month" type="month" required label="対象月（日本時間）" defaultValue={selected}
          slotProps={{ inputLabel: { shrink: true }, htmlInput: { min: '1000-01', max: fallback } }} />
        <AppButton type="submit">対象月の担当を確認</AppButton>
      </Stack>
      {!queue || queue.length === 0 ? <Alert severity="info" role="status">
        この月の締め解除・締め直しは表示できません。対象月と専用の担当権限を確認してください。
      </Alert> : <Stack component="ul" spacing={1.5} sx={{ m: 0, p: 0, listStyle: 'none' }}>
        {queue.map(c => {
          const { pin } = c;
          async function prepare() {
            'use server';
            return requestAttendanceReseal(pin);
          }
          return <li key={c.caseId}><SectionCard><Stack spacing={1.5}>
            <Typography>{c.officeLabel} / {c.workerLabel}</Typography>
            {c.operation === 'reopen' ? <AppButton href={`${root}/${c.caseId}`}>締めの解除を確認</AppButton>
              : <ResealPreparation prepare={prepare} href={href} />}
          </Stack></SectionCard></li>;
        })}
      </Stack>}
      <AppButton href="/app/attendance-v2" variant="text">勤怠V2へ戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
