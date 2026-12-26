import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { AppButton, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { externalWorkPorts,readExternalWorkNavigation } from '@/features/attendance-v2/external-work/externalWorkPorts';
import { ExternalWorkDateSelector,ExternalWorkEvidence,ExternalWorkOwnForm } from '@/features/attendance-v2/external-work/ExternalWorkPanels';
import { readOwnExternalWork,submitOwnExternalWork } from '@/features/attendance-v2/external-work/externalWorkWeb';
const path='/app/attendance-v2/me/external-work';
export const dynamic='force-dynamic';
export const metadata:Metadata={title:'他の雇用主で働いた日の申告',robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function OwnExternalWorkPage({searchParams}:Readonly<{searchParams:Promise<Record<string,string|string[]|undefined>>}>){
  if(!externalWorkPorts.permitted())notFound();
  const query=await searchParams;
  if(Object.keys(query).some(key=>key!=='date'))notFound();
  const nav=query.date===undefined?await readExternalWorkNavigation():null;
  const date=query.date??nav?.ownDate;
  const pin=await readOwnExternalWork(date,externalWorkPorts);
  if(!pin||!externalWorkPorts.permitted()||(nav&&JSON.stringify(nav.workspace)!==JSON.stringify(pin.context.workspace)))notFound();
  const receipt=pin.receipt,href=path+'?date='+encodeURIComponent(receipt.workDate);
  async function submit(input:unknown){'use server';return submitOwnExternalWork(pin!,input,externalWorkPorts);}
  return <PageLayout><PageBody maxWidth={760}>
    <PageHeader title="他の雇用主で働いた日の申告" description="この勤務先のために必要な最小限の外部勤務情報を、本人として申告します。"/>
    <Stack spacing={2}>
      <ExternalWorkDateSelector key={randomUUID()} date={receipt.workDate} path={path}>
        <ExternalWorkOwnForm current={receipt.current} date={receipt.workDate} href={href}
          action={receipt.submitGrant!==null?submit:undefined}>
          <PageSection component="section"><Typography component="h2" variant="h6">現在の申告</Typography>
            {receipt.current?<ExternalWorkEvidence data={receipt.current}/>:<Alert severity="info">この日は未申告です。外部勤務なしとはみなしません。</Alert>}
          </PageSection>
          {receipt.previousConfirmed&&<PageSection component="section"><Typography component="h2" variant="h6">前の確認済み版</Typography>
            <ExternalWorkEvidence data={receipt.previousConfirmed} previous/>
          </PageSection>}
        </ExternalWorkOwnForm>
      </ExternalWorkDateSelector>
      <AppButton href="/app/attendance-v2" variant="outlined">勤怠V2へ戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
