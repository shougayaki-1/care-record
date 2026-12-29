import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {multirate,multirateEnabled,multirateDeadlineLive} from '@/features/attendance-v2/multirate/multirateWeb';
import {MultirateScreen} from '../MultirateScreen';
import {AppButton,PageBody,PageHeader,PageLayout} from '@/components/ui';
import {Alert,Stack} from '@/components/ui/mui';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function MultirateOfferPage({params}:Readonly<{params:Promise<{offerId:string}>}>){
 if(!multirateEnabled())notFound();const found=await multirate.offer((await params).offerId);
 if(!found||!multirateEnabled())notFound();
 if(found.status==='held')return <PageLayout><PageBody maxWidth={860}><PageHeader title="複数単価の根拠確認"/><Stack spacing={2}><Alert severity="warning">現在の給与候補・勤怠の閲覧権限または対象範囲を確認できないため、明細の表示・提案・独立確認を保留しています。</Alert><AppButton href="/app/attendance-v2/admin/multirate-offers" variant="text">担当一覧へ戻る</AppButton></Stack></PageBody></PageLayout>;
 if(!multirateDeadlineLive(found.deadline))notFound();const pin=found.actionPin;
 async function act(form:FormData){'use server';return pin?multirate.submit(pin,form):{status:'held' as const};}
 return <MultirateScreen view={found.view} periodFrom={found.periodFrom} periodUntil={found.periodUntil} stage={found.stage} action={pin?act:undefined}/>;
}
