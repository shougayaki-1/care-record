import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {AppButton,PageBody,PageHeader,PageLayout,PageSection} from '@/components/ui';
import {Alert,Stack,Typography} from '@/components/ui/mui';
import {officeGrantDirectoryPath,officeGrantDirectoryUrl,parseOfficeDirectorySelection,prepareOfficeGrantFromDirectory,readOfficeGrantDirectory,type OfficePrepareOutcome} from './officeGrantDirectory';
import {officeGrantDirectoryPorts} from './officeGrantDirectoryPorts';
import {PrepareOfficeGrantForm} from './PrepareOfficeGrantForm';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function OfficeGrantPreparationPage({searchParams}:Readonly<{searchParams:Promise<{office?:string|string[];after?:string|string[]}>}>){
 if(!officeGrantDirectoryPorts.permitted())notFound();
 const q=await searchParams,selection=parseOfficeDirectorySelection(q.office,q.after);
 const result=selection?await readOfficeGrantDirectory(officeGrantDirectoryPorts,selection.officeId,selection.after):null;
 if(!officeGrantDirectoryPorts.permitted()||(!result&&selection?.officeId===null))notFound();
 const page=result?.page;
 return <PageLayout><PageBody maxWidth={760}><PageHeader title="事業所の設定専用権限の準備"
 description="現在の雇用主指定責任者が、個別の職員・用途・期間を明示して準備します。承認や権限の付与ではありません。"/>
 <Stack spacing={2}>
 {!page?<Alert severity="warning">現在の事業所・担当者を確認できません。最初から選択してください。</Alert>:
 page.status==='offices'?page.offices.map(o=><PageSection key={o.officeId}><Stack spacing={1}>
  <Typography component="h2" variant="subtitle1">{o.officeLabel}</Typography><AppButton href={officeGrantDirectoryUrl(o.officeId)}>対象職員を選択する</AppButton>
 </Stack></PageSection>):<>
 <Typography component="h2" variant="h6">{page.office.officeLabel}</Typography>
 {!page.targets.length?<Alert severity="info">現在、正当な対象者を確認できません。</Alert>:page.targets.map(t=>{
  const scope=page.office,workspace=result!.workspace,after=selection?.after??null;
  async function prepare(previous:OfficePrepareOutcome,form:FormData){'use server';return prepareOfficeGrantFromDirectory(officeGrantDirectoryPorts,workspace,scope,t,after,previous,form);}
  return <PageSection component="section" key={t.staffId}><Stack spacing={1.5}>
   <Typography component="h3" variant="subtitle1">{t.label}</Typography>
   <PrepareOfficeGrantForm minFrom={scope.minFrom} maxUntil={scope.maxUntil} action={prepare}/>
  </Stack></PageSection>;
 })}
 {page.next?<AppButton href={officeGrantDirectoryUrl(page.office.officeId,page.next)}>次の職員へ</AppButton>:null}
 {selection?.after?<AppButton variant="text" href={officeGrantDirectoryUrl(page.office.officeId)}>最初の職員一覧へ</AppButton>:null}
 </>}
 {selection?.officeId||!selection?<AppButton variant="text" href={officeGrantDirectoryPath}>事業所の選択へ戻る</AppButton>:null}
 <AppButton variant="text" href="/app/attendance-v2">勤怠・給与に戻る</AppButton>
 </Stack></PageBody></PageLayout>;
}
