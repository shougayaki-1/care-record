import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { isAttendanceV2RuntimePermitted } from '@/features/attendance-v2/access/runtimeSwitch';
import { deadline } from '../closePresentation';
import { closeInboxPath, readCloseInbox, readCloseInboxEntry } from './closeInbox';
import { closeInboxPorts } from './closeInboxPorts';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' };

export default async function CloseInboxPage({ searchParams }: Readonly<{
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}>) {
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const query = await searchParams;
  const page = await readCloseInbox(closeInboxPorts, query);
  // A consumed or expired cursor cannot be used to skip the first page.
  if (!page && (!query.after || !await readCloseInboxEntry(closeInboxPorts))) notFound();
  if (!isAttendanceV2RuntimePermitted()) notFound();
  const months = new Set(page?.items.filter(item => item.lane === 'month').map(item => item.target.slice(0, 7)));
  const nonworkMonths = new Set(page?.items.filter(item => item.lane === 'nonwork').map(item => item.target.slice(0, 7)));
  return (
    <PageLayout>
      <InnerPageHeader title="非勤務・初回月締めの担当確認票" titleComponent="h1" />
      <PageBody maxWidth="sm">
        <Stack spacing={2}>
          <Typography>保全担当が発行した有効な確認票です。対象と期限を確認し、各票で根拠を照合してから本人確認に進んでください。表示は日本時間です。</Typography>
          <Typography variant="body2" color="text.secondary">未提出から非勤務を推定しません。月締めができるかどうかは、個別の月票または事前検査を開いたときに全日を照合して判定します。</Typography>
          {[...nonworkMonths].map(month => (
            <AppButton key={month} href={closeInboxPath + '/nonwork?month=' + month} variant="outlined">
              {month} の非勤務をまとめて確認
            </AppButton>
          ))}
          {[...months].map(month => (
            <AppButton key={month} href={closeInboxPath + '/month?month=' + month} variant="outlined" sx={{ minHeight: 44 }}>
              {month} の初回月締めを事前検査
            </AppButton>
          ))}
          {!page?.items.length && (
            <Alert role="status" severity="info">このページの確認票を表示できません。最初から読み直してください。</Alert>
          )}
          {page?.items.map(({ lane, caseId, officeLabel, workerLabel, target, expiresAt }) => {
            const monthly = lane === 'month';
            const date = monthly ? target.slice(0, 7) : target;
            const title = monthly ? '初回月締め' : '非勤務';
            const href = '/app/attendance-v2/admin/closing/' + (monthly ? 'approved-month/' : 'nonwork/') + caseId;
            return (
              <SectionCard key={lane + caseId}>
                <Stack spacing={1} sx={{ overflowWrap: 'anywhere' }}>
                  <Typography component="h2" variant="subtitle1">{title}　<time dateTime={date}>{date}</time></Typography>
                  <Typography>{officeLabel}　{workerLabel}</Typography>
                  <Typography variant="body2">有効期限　<time dateTime={expiresAt}>{deadline.format(new Date(expiresAt))}</time></Typography>
                  <AppButton href={href} variant="outlined" sx={{ minHeight: 44 }}
                    aria-label={officeLabel + ' ' + workerLabel + ' ' + date + 'の' + title + '確認票を開く'}>
                    {title}確認票を開く
                  </AppButton>
                </Stack>
              </SectionCard>
            );
          })}
          {page?.next && <AppButton href={page.next} variant="outlined">続きの確認票を開く</AppButton>}
          <AppButton href={closeInboxPath} variant="outlined" intent="secondary">最初から読み直す</AppButton>
          <AppButton href="/app/attendance-v2" variant="text" intent="secondary">勤怠・給与に戻る</AppButton>
        </Stack>
      </PageBody>
    </PageLayout>
  );
}
