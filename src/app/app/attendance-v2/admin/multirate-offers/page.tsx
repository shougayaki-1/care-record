import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {AppButton,PageBody,PageHeader,PageLayout,PageSection} from '@/components/ui';
import {Alert,Stack,Typography} from '@/components/ui/mui';
import {multirate,multirateEnabled,multirateDeadlineLive} from '@/features/attendance-v2/multirate/multirateWeb';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function MultirateOfferList(){
 if(!multirateEnabled())notFound();const tasks=await multirate.list();if(!tasks||!multirateEnabled()||!tasks.every(t=>multirateDeadlineLive(Date.parse(t.expiresAt))))notFound();
 return <PageLayout><PageBody maxWidth={860}><PageHeader title="複数単価の根拠確認"/><Stack spacing={2}>
   <Alert severity="info">保護資料を確認する担当に割り当てられた案件のみ表示します。明細の表示と確認には、別途給与候補と勤怠の閲覧権限が必要です。給与を確定しません。</Alert>
   {tasks.length===0&&<Alert severity="info">表示できる案件はありません。</Alert>}
   {tasks.map(t=><PageSection key={t.caseId}><Stack spacing={1}><Typography>{t.periodFrom} から {t.periodUntil} の前日まで</Typography><Typography>{t.stage==='propose'?'提案':'独立確認'}</Typography><AppButton href={`/app/attendance-v2/admin/multirate-offers/${t.caseId}`}>確認案件を開く</AppButton></Stack></PageSection>)}
   <AppButton href="/app/attendance-v2" variant="text">勤怠・給与に戻る</AppButton></Stack></PageBody></PageLayout>;
}
