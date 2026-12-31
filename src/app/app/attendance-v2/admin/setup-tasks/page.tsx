import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { parseSetupTaskCursor, readSetupTaskInbox, setupTaskInboxPath, setupTaskPageUrl, setupTaskUrl } from './setupTaskInbox';
import { setupTaskInboxPorts } from './setupTaskInboxPorts';

export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
const names={'manual-issue':'本人初回提出権限の付与','manual-revoke':'本人初回提出権限の失効','payroll-setup':'給与検証設定の登録'} as const;
const deadline=new Intl.DateTimeFormat('ja-JP',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Tokyo'});
export default async function SetupTaskInboxPage({searchParams}:Readonly<{searchParams:Promise<{after?:string|string[];kind?:string|string[];stage?:string|string[]}>}>){
 if(!setupTaskInboxPorts.permitted())notFound();
 const query=await searchParams,after=parseSetupTaskCursor(query.after,query.kind,query.stage);
 const result=after===undefined?null:await readSetupTaskInbox(setupTaskInboxPorts,after);
 if(!setupTaskInboxPorts.permitted())notFound();
 if(!result && after===null)notFound();
 return <PageLayout><PageBody maxWidth={760}>
  <PageHeader title="勤怠・給与の設定担当案件" description="確認済み資料に基づいて受付済みの、現在担当する案件だけを表示します。"/>
  <Stack spacing={2}>
   {!result?<Alert severity="warning">現在の担当案件を確認できません。最初のページから確認してください。</Alert>:
    result.tasks.length===0?<Alert severity="info">現在表示できる続きの案件はありません。</Alert>:
    result.tasks.map(t=><PageSection component="section" key={t.kind+':'+t.decisionId}><Stack spacing={1.5}>
     <Typography component="h2" variant="subtitle1">{names[t.kind]}：{t.stage==='review'?'独立確認':'反映'}</Typography>
     <Typography>{t.label}</Typography>
     <Typography variant="body2" color="text.secondary">適用期間（日本時間）：{t.effectiveFrom} から {t.effectiveUntil} の前日まで</Typography>
     <Typography variant="body2" color="text.secondary">受付期限：<time dateTime={t.expiresAt}>{deadline.format(new Date(t.expiresAt))}</time></Typography>
     <AppButton href={setupTaskUrl(t)}>{t.stage==='review'?'確認内容を開く':'反映内容を開く'}</AppButton>
    </Stack></PageSection>)}
   {result?.next?<AppButton href={setupTaskPageUrl(result.next)}>次の担当案件へ</AppButton>:null}
   {after!==null?<AppButton variant="text" href={setupTaskInboxPath}>最初のページへ</AppButton>:null}
   <AppButton variant="text" href="/app/attendance-v2">勤怠・給与に戻る</AppButton>
  </Stack>
 </PageBody></PageLayout>;
}
