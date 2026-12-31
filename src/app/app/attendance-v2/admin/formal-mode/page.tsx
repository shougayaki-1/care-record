import { notFound } from 'next/navigation';
import { AppButton, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { modeLabel, operationLabel } from './operation';
import { controlsEnabled, readFormalModeInbox } from './operationsServer';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

const notice = {
  off: '指定された開始日の決裁を確認してから利用を開始します。',
  formal: '勤怠の利用には、業務ごとの有効な設定と専用権限が必要です。',
  'normal-stop': '権限のある過去の履歴だけを閲覧できます。新規の入力や集計は停止しています。',
  'emergency-stop': '履歴の閲覧を含め、勤怠V2の業務を停止しています。',
};
const clock = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', dateStyle: 'short', timeStyle: 'short' });

export default async function Page() {
  const result = await readFormalModeInbox().catch(() => null);
  if (!result || !controlsEnabled()) notFound();
  const { mode, modeVersion, effectiveFrom, items } = result.data;
  return <PageLayout>
    <InnerPageHeader title="勤怠V2の利用設定" titleComponent="h1" />
    <PageBody maxWidth="sm"><Stack spacing={2}>
      <SectionCard><Stack spacing={1}>
        <Typography component="h2" variant="h6">現在の状態　{modeLabel[mode]}</Typography>
        {effectiveFrom && <Typography>利用開始日　{effectiveFrom}</Typography>}
        <Typography color="text.secondary" variant="body2">運用モード版　{modeVersion}</Typography>
        <Alert severity={mode === 'emergency-stop' ? 'warning' : 'info'}>{notice[mode]}</Alert>
        <Typography variant="body2">停止中も提供記録・内勤記録・勤務予定は通常どおり保存できます。</Typography>
      </Stack></SectionCard>
      <Typography component="h2" variant="h6">担当する決裁</Typography>
      {items.length === 0 && <Typography>現在、操作できる決裁はありません。開始・停止・再開には担当者と対象を確認した決裁が必要です。</Typography>}
      {items.map(item => <SectionCard key={item.decisionId}><Stack spacing={1}>
        <Typography>期限（日本時間）　{clock.format(new Date(item.expiresAt))}</Typography>
        <AppButton intent={item.action === 'emergency' ? 'danger' : 'primary'}
          href={'/app/attendance-v2/admin/formal-mode/' + item.decisionId + (item.lane === 'review' ? '/review' : '')}>
          {operationLabel[item.action]}を{item.lane === 'review' ? '確認' : '反映'}
        </AppButton>
      </Stack></SectionCard>)}
      <AppButton intent="secondary" variant="text" href="/app/profile">アカウント設定に戻る</AppButton>
    </Stack></PageBody>
  </PageLayout>;
}
