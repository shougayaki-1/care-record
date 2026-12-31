import { randomUUID } from 'node:crypto';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { externalWorkPorts,readExternalWorkNavigation } from '@/features/attendance-v2/external-work/externalWorkPorts';
import { checkExternalWorkIntervals } from '@/features/attendance-v2/external-work/externalWorkModel';
import { ExternalWorkReviewList,ExternalWorkDateSelector,ExternalWorkEvidence,ExternalWorkReviewerForm } from '@/features/attendance-v2/external-work/ExternalWorkPanels';
import { readReviewExternalWork,reviewExternalWork } from '@/features/attendance-v2/external-work/externalWorkWeb';
const path='/app/attendance-v2/admin/external-work';
export const dynamic='force-dynamic';
export const metadata:Metadata={title:'外部勤務申告の独立確認',robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function ReviewExternalWorkPage({searchParams}:Readonly<{searchParams:Promise<Record<string,string|string[]|undefined>>}>){
  if(!externalWorkPorts.permitted())notFound();
  const query=await searchParams;
  if(Object.keys(query).some(key=>key!=='date'))notFound();
  const nav=query.date===undefined?await readExternalWorkNavigation():null;
  const date=query.date??nav?.adminDate;
  const read=await readReviewExternalWork(date,externalWorkPorts);
  if(!read||!externalWorkPorts.permitted()||(nav&&JSON.stringify(nav.workspace)!==JSON.stringify(read.context.workspace)))notFound();
  const href=path+'?date='+encodeURIComponent(read.date);
  return <PageLayout><PageBody maxWidth={760}>
    <PageHeader title="外部勤務申告の独立確認" description="担当する本人の現在の申告だけを確認します。外部雇用主の情報は取得しません。"/>
    <Stack spacing={2}>
      <ExternalWorkDateSelector key={randomUUID()} date={read.date} path={path}>
        {read.tasks.length===0?<Alert severity="info">現在表示できる担当申告はありません。</Alert>:<ExternalWorkReviewList rows={read.tasks.map(task=>{
          const pin={context:read.context,date:read.date,task};
          async function decide(input:unknown){'use server';return reviewExternalWork(pin,input,externalWorkPorts);}
          const {status,kind,intervals}=task.declaration;
          const group=status==='pending'
            ? (checkExternalWorkIntervals(kind,intervals)?.complete?'ready':'incomplete')
            : status;
          return {rowKey:randomUUID(),group,content:<PageSection component="section">
            {task.declaration.status==='pending'
              ? <ExternalWorkReviewerForm data={task.declaration} date={read.date} workerLabel={task.workerLabel} href={href} action={decide}/>
              : <Stack spacing={2}><Typography component="h2" variant="h6">{task.workerLabel}</Typography>
                <ExternalWorkEvidence data={task.declaration}/>
              </Stack>}
          </PageSection>};
        })}/>}
      </ExternalWorkDateSelector>
      <AppButton href="/app/attendance-v2" variant="outlined">勤怠・給与に戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
