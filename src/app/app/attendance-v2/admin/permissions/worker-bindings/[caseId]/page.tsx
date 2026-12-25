import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {AppButton,PageBody,PageHeader,PageLayout,PageSection} from '@/components/ui';
import {Alert,Stack,Typography} from '@/components/ui/mui';
import {confirmWorkerBinding,readWorkerBindingCase,workerBindingPath,type WorkerBindingOutcome} from '../workerBindingWeb';
import {workerBindingPorts} from '../workerBindingPorts';
import {WorkerBindingConfirm} from './WorkerBindingConfirm';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function WorkerBindingCasePage({params}:Readonly<{params:Promise<{caseId:string}>}>){
 if(!workerBindingPorts.permitted())notFound();
 const {caseId}=await params;const result=await readWorkerBindingCase(workerBindingPorts,caseId);
 if(!result||!workerBindingPorts.permitted())notFound();const {ticket,pin}=result;
 async function action(prior:WorkerBindingOutcome,form:FormData){'use server';return confirmWorkerBinding(workerBindingPorts,pin,prior,form);}
 return <PageLayout><PageBody maxWidth={760}><PageHeader title="職員・雇用の範囲を確認"/><Stack spacing={2}><PageSection component="section">
 <Typography component="h2" variant="h6">{ticket.action==='issue'?'登録':'停止'}：{ticket.stage==='review'?'独立確認':'責任者による反映'}</Typography>
 <Typography>{ticket.officeLabel}／{ticket.workerLabel}</Typography><Typography>有効期間：{ticket.from} から {ticket.until} の前日まで</Typography>
 <Typography>人間が確認した雇用・配属範囲です。給与契約や利用権限を登録しません。</Typography></PageSection>
 {ticket.canReauthenticateWithPassword?<WorkerBindingConfirm action={action} stage={ticket.stage}/>:<Alert severity="info">このアカウントでは本人確認を利用できません。</Alert>}
 <AppButton href={workerBindingPath} variant="text">担当案件へ戻る</AppButton></Stack></PageBody></PageLayout>;
}
