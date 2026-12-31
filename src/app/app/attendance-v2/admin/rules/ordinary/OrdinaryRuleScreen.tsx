'use client';
import { useActionState } from 'react';
import { AppButton, AppTextField, PageBody, PageHeader, PageLayout, PageSection } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import type { OrdinaryRuleResult, OrdinaryRuleTask } from './ordinaryRuleWeb';

const path='/app/attendance-v2/admin/rules/ordinary';
const weekday=['日','月','火','水','木','金','土'];
const deadline=new Intl.DateTimeFormat('ja-JP',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Tokyo'});
const stageLabel={propose:'根拠に基づく勤務規則版の提案',confirm:'別担当者の提案を独立確認'};
function duration(seconds:number){
  const h=Math.floor(seconds/3600),m=Math.floor((seconds%3600)/60),s=seconds%60;
  return `${h}時間${m?m+'分':''}${s?s+'秒':''}`;
}
function clock(seconds:number){
  const format=(n:number)=>String(n).padStart(2,'0');
  return `${format(Math.floor(seconds/3600))}:${format(Math.floor((seconds%3600)/60))}${seconds%60?':'+format(seconds%60):''}`;
}
function RuleScope({task}:Readonly<{task:OrdinaryRuleTask}>){
  return <Stack spacing={1}>
    <Typography component="h2" variant="subtitle1">{stageLabel[task.stage]}</Typography>
    <Typography>{task.workerLabel}／{task.officeLabel}</Typography>
    <Typography variant="body2">対象期間（日本時間）：{task.from} から {task.until} の前日まで</Typography>
    <Typography color="text.secondary" variant="body2">受付期限：<time dateTime={task.expiresAt}>{deadline.format(new Date(task.expiresAt))}</time></Typography>
  </Stack>;
}
export function OrdinaryRuleList({tasks,next,continued}:Readonly<{tasks:readonly OrdinaryRuleTask[];next:string|null;continued:boolean}>){
  return <PageLayout><PageBody maxWidth={760}><PageHeader title="通常勤務規則の担当案件"
    description="現在の担当権限で参照できる、確認済みの保護根拠に基づく規則版の提案・独立確認だけを表示します。"/>
    <Stack spacing={2}>
      {!tasks.length?<Alert severity="info">現在表示できる続きの案件はありません。最初の一覧から確認できます。</Alert>:tasks.map(task=>
        <PageSection component="section" key={task.id}><Stack spacing={1.5}>
          <RuleScope task={task}/>
          <AppButton href={path+'/'+task.id}>対象案件を開く</AppButton>
        </Stack></PageSection>)}
      {next&&<AppButton href={path+'?after='+next}>次の担当案件へ</AppButton>}
      {continued&&<AppButton href={path} variant="outlined">最初の一覧へ</AppButton>}
      <AppButton href="/app/attendance-v2" variant="text">勤怠・給与に戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
export type OrdinaryRuleAction=(form:FormData)=>Promise<OrdinaryRuleResult>;
export function OrdinaryRuleScreen({task,action}:Readonly<{task:OrdinaryRuleTask;action?:OrdinaryRuleAction}>){
  const [result,submit,pending]=useActionState<OrdinaryRuleResult|null,FormData>(async(previous,form)=>{
    if(previous)return previous;
    if(!action)return {status:'held'};
    try{return await action(form);}catch{return {status:'unknown'};}
  },null);
  const s=task.summary;
  return <PageLayout><PageBody maxWidth={760}><PageHeader title="通常勤務規則版の確認"
    description="保護された確認済み根拠の内容です。この画面で規則値や根拠を変更することはできません。"/>
    <Stack spacing={2}>
      <Alert severity="info">通常の勤務時間制度だけを対象とします。規則版の確認は、給与額の確定、支払、実働承認または別の制度の承認を意味しません。</Alert>
      <PageSection component="section"><Stack spacing={2}>
        <RuleScope task={task}/>
        <Typography component="h3" variant="subtitle1">今回の根拠で確認する値</Typography>
        <Box component="dl" sx={{m:0,display:'grid',gridTemplateColumns:{xs:'1fr',sm:'1fr 1fr'},gap:1}}>
          <Typography component="dt">週の起算日</Typography><Typography component="dd" sx={{m:0}}>{weekday[s.weekStartsOn]}曜日</Typography>
          <Typography component="dt">1日の基準時間</Typography><Typography component="dd" sx={{m:0}}>{duration(s.dailyLimitSeconds)}</Typography>
          <Typography component="dt">1週の基準時間</Typography><Typography component="dd" sx={{m:0}}>{duration(s.weeklyLimitSeconds)}</Typography>
          <Typography component="dt">深夜時間帯（日本時間）</Typography><Typography component="dd" sx={{m:0}}>{clock(s.nightWindow.startSecond)}〜{clock(s.nightWindow.endSecond)}（翌日）</Typography>
          <Typography component="dt">月の時間外集計の起算日</Typography><Typography component="dd" sx={{m:0}}>毎月{s.monthlyOvertimePeriod.startDay}日</Typography>
        </Box>
        <Alert severity="warning">週をまたぐ時間の配分、給与期間境界の配分は未確定です。該当する集計や給与確定は、この規則版の確認だけでは進めません。</Alert>
        {result?.status==='proposed'?<Alert severity="success" role="status">提案を記録しました。別担当者の独立確認が必要です。</Alert>:
          result?.status==='confirmed'?<Alert severity="success" role="status">規則版の独立確認を記録しました。給与の確定は行っていません。</Alert>:
          result?.status==='unknown'?<Alert severity="warning" role="status">結果を確認できません。同じ操作を繰り返さず、担当案件の状態を確認してください。</Alert>:
          result?.status==='held'?<Alert severity="warning" role="status">現在の権限、対象期間、確認根拠を確認してください。</Alert>:
          action&&task.canReauthenticateWithPassword?<Box component="form" action={submit} aria-busy={pending}><Stack spacing={1.5}>
            <AppTextField name="password" type="password" autoComplete="current-password" label="現在のパスワード" required disabled={pending} slotProps={{htmlInput:{maxLength:1024}}}/>
            <AppButton type="submit" loading={pending}>{task.stage==='propose'?'本人確認して提案を記録':'本人確認して独立確認を記録'}</AppButton>
          </Stack></Box>:<Alert severity="info">パスワードによる本人確認を利用できないため、現在は操作できません。</Alert>}
        <AppButton href={path} variant="outlined">担当案件に戻る</AppButton>
      </Stack></PageSection>
    </Stack>
  </PageBody></PageLayout>;
}
