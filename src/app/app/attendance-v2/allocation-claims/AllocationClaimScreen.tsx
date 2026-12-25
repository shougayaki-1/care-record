'use client';
import { useActionState } from 'react';
import { AppButton,AppTextField,PageBody,PageHeader,PageLayout,PageSection } from '@/components/ui';
import { Alert,Box,Stack,Typography } from '@/components/ui/mui';
import type { AllocationClaimCard,AllocationClaimReply,AllocationClaimView } from './allocationClaimWeb';

// Keep the client module free of server-only imports.
const path='/app/attendance-v2/allocation-claims';
const kinds={allowance:'手当',expense:'経費（賃金とは別）'};
const phases={submit:'本人提出待ち',pending:'別担当者の独立確認待ち',confirm:'独立確認の対象',confirmed:'根拠確認済み',returned:'返戻済み'};
const units={visit:'訪問の対象件数',distance:'確認する距離（km）','actual-cost':'申告した実費（円）'};
const suffix={visit:' 件',distance:' km','actual-cost':' 円'};
const warning='対象の確認済み原本と支給項目に基づいて数量・実費を提出し、別の担当者が確認します。単価による金額計算、給与確定、経費の支払ではありません。';

function Summary({task}:Readonly<{task:AllocationClaimCard}>){
 return <Stack spacing={0.5}>
  <Typography component="h2" variant="subtitle1">{task.workerLabel}：{phases[task.stage]}</Typography>
  <Typography>{task.itemLabel}（{kinds[task.kind]}）</Typography>
  <Typography color="text.secondary" variant="body2">対象日：{task.workDate}（日本時間）／対象月：{task.periodFrom} から {task.periodUntil} の前日まで</Typography>
  {task.replacesPrior&&<Typography color="text.secondary" variant="body2">訂正の受付です。以前の確認記録は変更しません。</Typography>}
 </Stack>;
}
export function AllocationClaimList({tasks,nextCursor}:Readonly<{tasks:readonly AllocationClaimCard[];nextCursor:string|null}>){
 return <PageLayout><PageBody maxWidth={820}>
  <PageHeader title="訪問・距離・実費の根拠" description="現在の専用権限で開ける担当案件だけを表示します。"/>
  <Stack spacing={2}><Alert severity="info">{warning}</Alert>
   {tasks.map(task=><PageSection component="section" key={task.caseId}><Stack spacing={1}>
     <Summary task={task}/><AppButton href={path+'/'+task.caseId}>担当案件を確認</AppButton>
   </Stack></PageSection>)}
   {nextCursor&&<AppButton href={path+'?after='+nextCursor} variant="outlined">次の担当案件</AppButton>}
   <AppButton href={path} variant="text">担当一覧の最初に戻る</AppButton>
   <AppButton href="/app/attendance-v2" variant="text">勤怠V2へ戻る</AppButton>
  </Stack>
 </PageBody></PageLayout>;
}
type Action=(form:FormData)=>Promise<AllocationClaimReply>;
export function AllocationClaimScreen({view,action}:Readonly<{view:AllocationClaimView;action?:Action}>){
 const [response,submit,pending]=useActionState<AllocationClaimReply|null,FormData>(async(previous,form)=>{
  if(previous)return previous;
  if(!action)return {status:'held'};
  try{return await action(form);}catch{return {status:'unknown'};}
 },null);
 return <PageLayout><PageBody maxWidth={820}>
   <PageHeader title="訪問・距離・実費の根拠の確認" description="特定の確認済み訪問原本と支給項目に対応する一件の根拠です。"/>
   <Stack spacing={2}><Alert severity="info">{warning}</Alert>
    <PageSection component="section"><Stack spacing={1.5}>
     <Summary task={view}/>
     <Typography color="text.secondary">参照先の訪問原本は保護された経路で確認してください。既存提供記録の件数や交通費既定値をそのまま給与・経費の根拠とは扱いません。</Typography>
     {view.operand!==null?<Typography>提出した{units[view.unit]}：{view.operand}{suffix[view.unit]}（原精度）</Typography>:
      <Typography color="text.secondary">未提出の数量をゼロとはみなしません。</Typography>}
     {response?.status==='submitted'?<Alert severity="success" role="status">本人提出を記録しました。別担当者の独立確認待ちです。</Alert>:
      response?.status==='confirmed'?<Alert severity="success" role="status">独立確認を記録しました。給与・経費の支払は未確定です。</Alert>:
      response?.status==='returned'?<Alert severity="info" role="status">返戻を記録しました。訂正は別の受付から行います。</Alert>:
      response?.status==='held'?<Alert severity="warning">処理しませんでした。担当一覧から原本、版、権限を確認してください。</Alert>:
      response?.status==='unknown'?<Alert severity="warning">結果を確認できません。同じ操作を再送せず、担当一覧から状態を確認してください。</Alert>:
      action&&view.canAct?<Box component="form" action={submit} aria-busy={pending}><Stack spacing={1.5}>
        {view.stage==='submit'&&<AppTextField name="operand" label={units[view.unit]} type="text" required disabled={pending}
         helperText={view.unit==='visit'?'この原本について 0 または 1 を明示してください。':view.unit==='distance'?'確認した距離を、丸めず小数6桁以内で入力してください。':'確認した実費を、丸めず小数6桁以内で入力してください。'}
         slotProps={{htmlInput:{inputMode:view.unit==='visit'?'numeric':'decimal',autoComplete:'off'}}}/>}
        {view.stage==='confirm'&&<Alert severity="warning">提出された値と保護原本・対象条件を独立して確認します。確認できない場合は返戻してください。</Alert>}
        <AppTextField type="password" name="password" label="現在のパスワード" autoComplete="current-password" required disabled={pending} slotProps={{htmlInput:{maxLength:1024}}}/>
        {view.stage==='submit'?<AppButton type="submit" loading={pending}>本人確認して提出</AppButton>:<Stack direction={{xs:'column',sm:'row'}} spacing={1}>
         <AppButton type="submit" name="decision" value="confirmed" loading={pending}>本人確認して独立確認</AppButton>
         <AppButton type="submit" name="decision" value="returned" variant="outlined" disabled={pending}>確認できないため返戻</AppButton>
        </Stack>}
      </Stack></Box>:<Typography variant="body2" color="text.secondary">{view.stage==='pending'?'独立確認前の値です。':view.stage==='confirmed'?'確認済み原本ですが、給与額や支払の確定ではありません。':view.stage==='returned'?'返戻された値は確認済み根拠ではありません。':'現在の権限では操作できません。'}</Typography>}
    </Stack></PageSection>
    <AppButton href={path} variant="outlined">担当一覧へ戻る</AppButton>
   </Stack>
 </PageBody></PageLayout>;
}
