import { notFound } from 'next/navigation';
import { getFormerPayrollStatements } from '@/app/actions/normalPayroll';
import { duration } from '@/features/attendance/work/format';
import { PublishedStatements } from '@/features/attendance/payroll/PublishedStatements';
import { AppButton, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { readFormerDesks, submitFormerContact } from './desk';
import { FormerRequest } from './FormerRequest';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

export default async function Page() {
  const [current, published] = await Promise.all([
    readFormerDesks().catch(() => null), getFormerPayrollStatements(),
  ]);
  const statements = published.ok ? published.data : [];
  if (!current && !published.ok) notFound();
  return <PageLayout sx={{ height: '100dvh' }}>
    <InnerPageHeader title="退職後の本人窓口" titleComponent="h1" />
    <PageBody maxWidth="sm"><Stack spacing={2}>
      <Typography>本人確認済みの窓口で、公開期間内の明細を確認できます。{current
        ? '閲覧期間の終了後も、開示や訂正方法の案内を依頼できます。'
        : '開示や訂正方法については、勤務していた事業所へお問い合わせください。'}</Typography>
      {!published.ok && <Alert severity="warning">公開明細の確認ができませんでした。時間をおいてもう一度お試しください。</Alert>}
      {!current && published.ok && statements.length === 0 && <Alert severity="info">
        現在このアカウントで確認できる明細はありません。公開時期や閲覧期限は勤務していた事業所にご確認ください。
      </Alert>}
      {statements.length > 0 && <PublishedStatements statements={statements} />}
      {current?.desks.map(({ desk, office, lastDay, statements, correctionOpen, readOnly }) => {
        const pin = current.pin;
        async function send(form: FormData) {
          'use server';
          return submitFormerContact(pin, desk, form);
        }
        return <SectionCard key={desk}><Stack spacing={2}>
          <Typography component="h2" variant="h6">{office}の本人窓口</Typography>
          {lastDay && <Typography>公開明細の閲覧期限　{lastDay}（日本時間）</Typography>}
          {statements.map((s, i) => <Stack key={i} spacing={0.5}>
            <Typography component="h3" variant="subtitle1">公開済み給与明細　{s.from} ～ {s.through}</Typography>
            <Typography>実働　{duration(s.seconds)}</Typography>
            <Typography>時給　{s.rate.toLocaleString('ja-JP')}円</Typography>
            <Typography>控除前の確定額　{s.gross.toLocaleString('ja-JP')}円</Typography>
            <Typography>閲覧期限　{s.lastDay}（日本時間）</Typography>
          </Stack>)}
          {readOnly ? <Typography>現在は公開済みの履歴だけを閲覧できます。新しい依頼の受付は停止中です。</Typography> : <>
          <Typography>依頼後に受付番号を表示します。申請だけで確定済みの記録や給与が変わることはありません。</Typography>
          {correctionOpen && <FormerRequest purpose="correction" send={send} />}
          <FormerRequest purpose="disclosure" send={send} />
          <FormerRequest purpose="inquiry" send={send} />
          </>}
        </Stack></SectionCard>;
      })}
      <AppButton href="/app" variant="text">アプリに戻る</AppButton>
    </Stack></PageBody>
  </PageLayout>;
}
