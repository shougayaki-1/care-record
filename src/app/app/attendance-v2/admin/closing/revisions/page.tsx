import { randomUUID } from 'node:crypto';
import { RevisionQueue } from './RevisionQueue';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { readSelfAttendanceActiveWorkspace } from '../../../me/readSelfAttendanceWorkspace';
import { recloseMonth, ref } from '../../../manualRevisionContract';
import { prepareResealQueue, requestAttendanceReseal } from '../../../manualRevisionServer';
import { ResealPreparation } from './MonthRevisionForms';
import { discoveryPath } from './discover/monthDiscoveryWeb';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };
const root = '/app/attendance-v2/admin/closing/revisions';
function previousJstMonth() {
  const date = new Date(Date.now() + 9 * 3600 * 1000);
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
}
export default async function AttendanceResealQueue({ searchParams }: Readonly<{
  searchParams: Promise<{ month?: string | string[]; after?: string | string[] }>;
}>) {
  if (!isAttendanceV2RuntimePermitted() || !await readSelfAttendanceActiveWorkspace()) notFound();
  const { month, after } = await searchParams;
  const fallback = previousJstMonth();
  const parsed = recloseMonth.safeParse(month ?? fallback);
  const cursor = after === undefined ? undefined : ref.safeParse(after);
  const queue = parsed.success && parsed.data.slice(0, 7) <= fallback && (cursor === undefined || cursor.success)
    ? await prepareResealQueue(parsed.data, cursor?.success ? cursor.data : undefined) : null;
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const selected = parsed.success ? parsed.data.slice(0, 7) : fallback;
  const href = `${root}?month=${selected}`;
  const pageHref = cursor?.success ? href + '&after=' + encodeURIComponent(cursor.data) : href;
  const returnQuery = '?month=' + selected + (cursor?.success ? '&after=' + encodeURIComponent(cursor.data) : '');
  return <PageLayout><InnerPageHeader title="勤怠の締め解除・締め直し" titleComponent="h1" /><PageBody maxWidth="sm">
    <Stack spacing={2}>
      <Typography>締めた月の訂正が承認されたら、職員ごとにすべての訂正日を確認して勤怠の締めを解除します。未確認の日がある月は締め直せません。給与・請求の締めは変更しません。</Typography>
      <AppButton href={discoveryPath} variant="outlined">担当がある月を探す</AppButton>
      <RevisionQueue key={randomUUID()} selected={selected} latest={fallback}
        items={queue?.cases.map(c => {
          const { pin } = c;
          async function prepare() {
            'use server';
            return requestAttendanceReseal(pin);
          }
          return { operation: c.operation, card: <SectionCard><Stack spacing={1.5}>
            <Typography>{c.officeLabel} / {c.workerLabel}</Typography>
            {c.operation === 'reclose' ? <ResealPreparation prepare={prepare} href={pageHref} returnQuery={returnQuery} />
              : <AppButton href={`${root}/${c.caseId}${returnQuery}`}>
                {c.operation === 'recover' ? '締め解除後の変更を再確認' : '締めの解除を確認'}
              </AppButton>}
          </Stack></SectionCard> };
        }) ?? []}>
        {!queue || queue.cases.length === 0 ? <Alert severity="info" role="status">
          {queue?.nextCaseId ? 'このページに操作できる担当案件はありません。続きの案件も確認できます。'
            : after !== undefined ? 'このページは表示できません。最初のページから担当案件を確認してください。'
            : 'この月の締め解除・締め直しは表示できません。対象月と専用の担当権限を確認してください。'}
        </Alert> : null}
        <Stack direction="row" spacing={1}>
          {after !== undefined && <AppButton href={href} variant="text">最初のページへ</AppButton>}
          {queue?.nextCaseId && <AppButton href={href + '&after=' + encodeURIComponent(queue.nextCaseId)} variant="outlined">続きの担当案件を確認</AppButton>}
        </Stack>
      </RevisionQueue>
      <AppButton href="/app/attendance-v2" variant="text">勤怠・給与に戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
