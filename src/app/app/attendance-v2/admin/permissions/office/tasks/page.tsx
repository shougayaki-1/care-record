import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {AppButton,PageBody,PageHeader,PageLayout,PageSection} from '@/components/ui';
import {Alert,Stack,Typography} from '@/components/ui/mui';
import {officeGrantTaskInboxPath,officeGrantTaskPageUrl,officeGrantTaskUrl,parseOfficeGrantTaskCursor,readOfficeGrantTasks} from './officeGrantTaskInbox';
import {officeGrantTaskInboxPorts} from './officeGrantTaskInboxPorts';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
const deadline=new Intl.DateTimeFormat('ja-JP',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Tokyo'});
export default async function OfficeGrantTasksPage({searchParams}:Readonly<{searchParams:Promise<{after?:string|string[];stage?:string|string[]}>}>){
 if(!officeGrantTaskInboxPorts.permitted())notFound();
 const q=await searchParams,after=parseOfficeGrantTaskCursor(q.after,q.stage);
 const result=after===undefined?null:await readOfficeGrantTasks(officeGrantTaskInboxPorts,after);
 if(!officeGrantTaskInboxPorts.permitted()||(!result&&after===null))notFound();
 return <PageLayout><PageBody maxWidth={760}>
 <PageHeader title="事業所設定権限の担当案件" description="保護原本との照合が済んだ、現在の独立確認または反映の担当案件だけを表示します。"/>
 <Stack spacing={2}>
 {!result?<Alert severity="warning">現在の担当案件を確認できません。最初の一覧から確認してください。</Alert>:result.tasks.length===0?
 <Alert severity="info">現在表示できる続きの案件はありません。</Alert>:result.tasks.map(t=><PageSection component="section" key={t.id}><Stack spacing={1.5}>
  <Typography component="h2" variant="subtitle1">{t.permission==='read-office-settings'?'設定閲覧': '設定反映'}権限の{t.action==='issue'?'付与':'失効'}：{t.stage==='review'?'独立確認':'反映'}</Typography>
  <Typography>{t.officeLabel}／{t.recipientLabel}</Typography>
  <Typography variant="body2" color="text.secondary">権限の期間（日本時間）：{t.from} から {t.until} の前日まで</Typography>
  <Typography variant="body2" color="text.secondary">受付期限：<time dateTime={t.expiresAt}>{deadline.format(new Date(t.expiresAt))}</time></Typography>
  <AppButton href={officeGrantTaskUrl(t)}>{t.stage==='review'?'独立確認の内容を開く':'反映内容を開く'}</AppButton>
 </Stack></PageSection>)}
 {result?.next?<AppButton href={officeGrantTaskPageUrl(result.next)}>次の担当案件へ</AppButton>:null}
 {after!==null?<AppButton variant="text" href={officeGrantTaskInboxPath}>最初の一覧へ</AppButton>:null}
 <AppButton variant="text" href="/app/attendance-v2">勤怠・給与に戻る</AppButton>
 </Stack></PageBody></PageLayout>;
}
