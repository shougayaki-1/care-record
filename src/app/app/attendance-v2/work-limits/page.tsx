import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout } from '@/components/ui';
import { WorkWarningCard } from './WorkWarnings';
import { readWorkWarnings } from './read';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;

export default async function WorkLimits() {
  const rows = await readWorkWarnings();
  if (!rows.length) notFound();
  return <PageLayout>
    <PageBody maxWidth={760}>
      <PageHeader title="勤務目標と上限" description="昨日までの承認済み実績と今日以降の確定予定から集計します。勤務目標は調整の目安です。通知を読んでも要確認の項目は残ります。" />
      {rows.map((row,index) => <WorkWarningCard row={row} key={index} />)}
      <AppButton href="/app/attendance-v2" variant="text">勤怠・給与に戻る</AppButton>
    </PageBody>
  </PageLayout>;
}
