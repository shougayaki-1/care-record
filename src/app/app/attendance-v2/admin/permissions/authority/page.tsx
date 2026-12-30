import { notFound } from 'next/navigation';
import { AppButton, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { actions, applyAuthorityReview, readAuthorityReviews } from './authority';
import { ConfirmAuthority } from './ConfirmAuthority';

export const dynamic = 'force-dynamic';
export const metadata = { robots: { index: false, follow: false }, referrer: 'no-referrer' } as const;
export default async function Page() {
  const active = await readAuthorityReviews().catch(() => null);
  if (!active) notFound();
  const { pin, items } = active;
  return <PageLayout>
    <InnerPageHeader title="権限委任と責任者の管理" titleComponent="h1" />
    <PageBody maxWidth="sm"><Stack spacing={2}>
      <Typography>雇用主が指定した決裁を、雇用主ごとにまとめて20件まで表示します。委任と業務の利用権限は別に管理します。</Typography>
      {!items.length && <Typography role="status">現在反映できる決裁はありません。</Typography>}
      {items.map(({ review, decision, ...card }) => {
        async function apply(form: FormData) {
          'use server';
          return applyAuthorityReview(pin, decision, review, form);
        }
        return <SectionCard key={review}><Stack spacing={1.5} sx={{ overflowWrap: 'anywhere' }}>
          <Typography variant="h6" component="h2">{actions[card.action]}</Typography>
          <Typography>{card.employer}　{card.office}</Typography>
          <Typography>指定先　{card.recipient}</Typography>
          <Typography>対象　{card.operationLabel}{card.relation && (card.relation === 'own' ? '（本人）' : '（本人以外）')}</Typography>
          {card.subject && <Typography>対象職員　{card.subject}</Typography>}
          <Typography>対象日　{card.scopeFrom}から{card.scopeUntil}の前日まで</Typography>
          <Typography>有効期間　{card.validFrom}から{card.validUntil}の前日まで</Typography>
          <Typography>範囲の版　{card.binding}{card.contract && '　雇用契約の版 ' + card.contract}
            {card.payroll && '　給与契約の版 ' + card.payroll}</Typography>
          {card.groupId && <Typography>対象グループ　{card.groupId}</Typography>}
          {card.basis && <Typography>付与元の版　{card.basis}</Typography>}
          {card.prior && <Typography>変更前の版　{card.prior}</Typography>}
          {card.ratifies && <Typography>再承認する版　{card.ratifies}</Typography>}
          <Typography>決裁理由　{card.reason}</Typography>
          <Typography>確認期限　{new Date(card.expires).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' })}（日本時間）</Typography>
          {card.action === 'exception' && <Alert severity="info">本人の一次承認には別途対象日の指定が必要です。最終承認は別の担当者が行います。</Alert>}
          {card.password ? <ConfirmAuthority apply={apply} /> : <Alert severity="warning">現在の認証方法では反映できません。</Alert>}
        </Stack></SectionCard>;
      })}
      <AppButton href="/app/attendance-v2" variant="outlined">勤怠の一覧に戻る</AppButton>
    </Stack></PageBody>
  </PageLayout>;
}
