import type {Metadata} from 'next';
import {notFound} from 'next/navigation';
import {AppButton,PageBody,PageHeader,PageLayout,PageSection} from '@/components/ui';
import {Alert,Stack,Typography} from '@/components/ui/mui';
import {parseWorkerBindingCursor,readWorkerBindingTasks,workerBindingCasePath,workerBindingPagePath,workerBindingPath} from './workerBindingWeb';
import {workerBindingPorts} from './workerBindingPorts';
export const dynamic='force-dynamic';
export const metadata:Metadata={robots:{index:false,follow:false},referrer:'no-referrer'};
export default async function WorkerBindingTasksPage({searchParams}:Readonly<{searchParams:Promise<{after?:string|string[]}>}>){
 if(!workerBindingPorts.permitted())notFound();const after=parseWorkerBindingCursor((await searchParams).after);
 const result=after===undefined?null:await readWorkerBindingTasks(workerBindingPorts,after);
 if(!workerBindingPorts.permitted()||(!result&&after===null))notFound();
 return <PageLayout><PageBody maxWidth={760}><PageHeader title="職員・雇用関係の担当案件" description="確認済み保護原本を、雇用主の別の担当者が確認し、責任者が登録します。勤怠・給与・休日暦の利用権限は付与しません。"/>
 <Stack spacing={2}>{!result?<Alert severity="warning">現在の案件を確認できません。最初の一覧から確認してください。</Alert>:
 !result.tasks.length?<Alert severity="info">現在表示できる続きの案件はありません。</Alert>:result.tasks.map(t=><PageSection key={t.caseId} component="section">
 <Stack spacing={1}><Typography component="h2" variant="subtitle1">{t.action==='issue'?'職員範囲の登録':'職員範囲の停止'}：{t.stage==='review'?'独立確認':'責任者による反映'}</Typography>
 <Typography>{t.officeLabel}／{t.workerLabel}</Typography><Typography>有効期間：{t.from} から {t.until} の前日まで</Typography>
 <AppButton href={workerBindingCasePath(t.caseId)}>確認内容を開く</AppButton></Stack></PageSection>)}
 {result?.next?<AppButton href={workerBindingPagePath(result.next)}>次の担当案件へ</AppButton>:null}{after!==null?<AppButton href={workerBindingPath} variant="text">最初の一覧へ</AppButton>:null}
 <AppButton href="/app/attendance-v2" variant="text">勤怠・給与に戻る</AppButton></Stack></PageBody></PageLayout>;
}
