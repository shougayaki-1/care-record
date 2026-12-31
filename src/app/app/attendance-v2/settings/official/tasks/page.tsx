import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {AppButton,PageBody,PageHeader,PageLayout,PageSection} from '@/components/ui';
import {Alert,Stack,Typography} from '@/components/ui/mui';
import {sourceNames} from '../presentation';
import {officeSourceTaskInboxPath,officeSourceTaskPageUrl,officeSourceDecisionUrl,parseOfficeSourceCursor,readOfficeSourceTasks,startOfficeSourceTask,type SourceStartOutcome} from './officeSourceTaskInbox';
import {officeSourceTaskInboxPorts} from './officeSourceTaskInboxPorts';
import {StartOfficeSourceTask} from './StartOfficeSourceTask';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
const deadline=new Intl.DateTimeFormat('ja-JP',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Tokyo'});
const titles={start:'受付済み設定の承認準備',approve:'独立責任者の承認',apply:'正式出典設定への反映'} as const;
export default async function OfficeSourceTasksPage({searchParams}:Readonly<{searchParams:Promise<{after?:string|string[];stage?:string|string[]}>}>){
 if(!officeSourceTaskInboxPorts.permitted())notFound();
 const q=await searchParams,after=parseOfficeSourceCursor(q.after,q.stage);
 const result=after===undefined?null:await readOfficeSourceTasks(officeSourceTaskInboxPorts,after);
 if(!officeSourceTaskInboxPorts.permitted()||(!result&&after===null))notFound();
 return <PageLayout><PageBody maxWidth={760}><PageHeader title="正式な勤務実績出典の設定担当案件"
 description="確認済みの設定案を、専用権限と独立承認で進めます。給与・勤務実績そのものは変更しません。"/>
 <Stack spacing={2}>
 {!result?<Alert severity="warning">担当案件を確認できません。最初の一覧から確認してください。</Alert>:result.tasks.length===0?
 <Alert severity="info">現在表示できる続きの案件はありません。</Alert>:result.tasks.map(t=>{
  const expectedWorkspace=result.workspace;
  async function start(prior:SourceStartOutcome,form:FormData){'use server';return startOfficeSourceTask(officeSourceTaskInboxPorts,expectedWorkspace,t,after??null,prior,form);}
  return <PageSection component="section" key={t.stage+':'+t.id}><Stack spacing={1.5}>
  <Typography component="h2" variant="subtitle1">{titles[t.stage]}</Typography>
  <Typography>{t.officeLabel}：{sourceNames[t.source]}</Typography>
  <Typography color="text.secondary" variant="body2">適用期間（日本時間）：{t.from} から {t.until} の前日まで</Typography>
  <Typography color="text.secondary" variant="body2">受付期限：<time dateTime={t.expiresAt}>{deadline.format(new Date(t.expiresAt))}</time></Typography>
  {t.stage==='start'?<StartOfficeSourceTask action={start}/>:<AppButton href={officeSourceDecisionUrl(result.organizationId,t)}>設定の確認内容を開く</AppButton>}
  </Stack></PageSection>;
 })}
 {result?.next?<AppButton href={officeSourceTaskPageUrl(result.next)}>次の担当案件へ</AppButton>:null}
 {after!==null?<AppButton variant="text" href={officeSourceTaskInboxPath}>最初の一覧へ</AppButton>:null}
 <AppButton variant="text" href="/app/attendance-v2">勤怠・給与に戻る</AppButton>
 </Stack></PageBody></PageLayout>;
}
