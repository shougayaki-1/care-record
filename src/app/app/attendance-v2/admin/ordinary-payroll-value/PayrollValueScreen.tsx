'use client';
import { useActionState } from 'react';
import { AppButton,AppTextField,PageBody,PageHeader,PageLayout,PageSection } from '@/components/ui';
import { Alert,Box,Stack,Typography } from '@/components/ui/mui';
import { confirmedFinalYenCeiling,finalYenCeilingDescription } from '@/features/attendance-v2/payroll-policy/amountRounding';
import type { PayrollValueCard,PayrollValueReply,PayrollValueView } from './payrollValueWeb';

const path='/app/attendance-v2/admin/ordinary-payroll-value';
const phase={propose:'根拠の提案',confirm:'別担当者による独立確認',selected:'金額の根拠を確認済み'};
const kind={'base-pay':'基本給','statutory-premium':'法定割増項目',allowance:'独自手当',expense:'経費（賃金とは別）'};
const category={'ordinary-overtime':'通常の時間外',over60:'月60時間超',holiday:'法定休日',night:'深夜'};
const warning='保護資料に登録済みの金額根拠を確認する工程です。給与を確定・出力・支払する操作ではありません。';
const yen=new Intl.NumberFormat('ja-JP',{maximumFractionDigits:0});
function percentBps(value:number){
  const s=String(value).padStart(3,'0');
  return s.slice(0,-2)+'.'+s.slice(-2)+'%';
}
function summary(v:PayrollValueCard){
  return <Stack spacing={0.5}>
    <Typography component="h2" variant="subtitle1">{v.workerLabel}：{phase[v.stage]}</Typography>
    <Typography>対象期間（日本時間）：{v.from} から {v.until} の前日まで</Typography>
    <Typography>正式算定元：{v.sourceKind==='internal'?'内部算定':'確認済み外部算定'}</Typography>
    <Typography>締めの実働出典：{v.sourceFamily==='visit-included'?'訪問日の確定を含む締め':'確認済み手入力の締め'}</Typography>
    <Typography color="text.secondary" variant="body2">{v.replacesPrior?'既存の金額根拠を切り替える案件（旧版は保全）':'新規の金額根拠を確認する案件'}</Typography>
  </Stack>;
}
export function PayrollValueList({tasks}:Readonly<{tasks:readonly PayrollValueCard[]}>){
  return <PageLayout><PageBody maxWidth={820}>
    <PageHeader title="給与候補の金額根拠の担当案件"/>
    <Stack spacing={2}>
      <Alert severity="info">{warning}</Alert>
      {tasks.map(task=><PageSection component="section" key={task.caseId}><Stack spacing={1.5}>
        {summary(task)}
        <AppButton href={path+'/'+task.caseId}>根拠の担当案件を開く</AppButton>
      </Stack></PageSection>)}
      <AppButton href="/app/attendance-v2" variant="text">勤怠・給与に戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
export type PayrollValueAction=(form:FormData)=>Promise<PayrollValueReply>;
export function PayrollValueScreen({view,action}:Readonly<{view:PayrollValueView;action?:PayrollValueAction}>){
  const [outcome,submit,pending]=useActionState<PayrollValueReply|null,FormData>(async(previous,form)=>{
    if(previous)return previous;
    if(!action)return {status:'held'};
    try{return await action(form);}catch{return {status:'unknown'};}
  },null);
  return <PageLayout><PageBody maxWidth={820}>
    <PageHeader title="給与候補の金額根拠" description="対象期間に適用する根拠を提案、または別担当者が独立して確認します。"/>
    <Stack spacing={2}>
      <Alert severity="info">{warning}</Alert>
      <PageSection component="section"><Stack spacing={1.5}>
        {summary(view)}
        {view.sourceKind==='external-confirmed'&&<Alert severity="warning">この契約の内部金額は比較に使います。外部の正式な結果を採用・更新するものではありません。</Alert>}
        <Typography>確認済み時給：{yen.format(view.hourlyYen)} 円／時間</Typography>
        {view.roundingMode===confirmedFinalYenCeiling?<Typography>{finalYenCeilingDescription}</Typography>:
          <Typography>終端の金額処理：{view.roundingMode==='none'?'丸めなし':'確認済み規程への参照あり（丸めの適用は保留）'}</Typography>}
        <Typography component="h3" variant="subtitle1">法定区分ごとの設定根拠</Typography>
        <Box component="ul" sx={{m:0,pl:2}}>
          {view.statutoryRates.map(rate=><Typography component="li" key={rate.category} variant="body2">
            {category[rate.category]}：法定基準 {percentBps(rate.requiredBps)}／設定 {rate.proposedBps===null?'なし（0%ではありません）':percentBps(rate.proposedBps)}
          </Typography>)}
        </Box>
        <Typography component="h3" variant="subtitle1">対象期間の支給項目の根拠</Typography>
        <Box component="ul" sx={{m:0,pl:2}}>
          {view.items.map((entry,i)=><Box component="li" key={i} sx={{mb:1.5}}>
            <Typography fontWeight={600} sx={{overflowWrap:'anywhere'}}>{entry.label}（{kind[entry.kind]}）</Typography>
            <Typography variant="body2">
              {entry.method==='contract-hourly'?'確認済み時給を使う':
                entry.proposedBps!==null?'設定上の割増率：'+percentBps(entry.proposedBps):
                entry.amountYen!==null?'月の確認額：'+yen.format(entry.amountYen)+' 円':'適用根拠を確認できません'}
              {entry.premiumCategory!==null?'／対象：'+category[entry.premiumCategory]:''}
              {entry.creditCategory!==null?'／法定額への充当候補：'+category[entry.creditCategory]:''}
            </Typography>
          </Box>)}
        </Box>
        <Typography variant="body2" color="text.secondary">表示された率は設定された根拠です。法定必要額・不足額・適用の最終判断ではありません。操作前に保護資料を別途確認してください。</Typography>
        {outcome?.status==='proposed'?<Alert severity="success" role="status">提案を記録しました。別担当者の独立確認待ちです。</Alert>:
          outcome?.status==='selected'?<Alert severity="success" role="status">金額根拠の独立確認を記録しました。給与は確定していません。</Alert>:
          outcome?.status==='unknown'?<Alert severity="warning">結果を確認できません。同じ操作を繰り返さず、担当一覧から状態を確認してください。</Alert>:
          outcome?.status==='held'?<Alert severity="warning">処理しませんでした。担当一覧から現在の権限、状態、適用版を確認してください。</Alert>:
          action&&view.canAct?<Box component="form" action={submit} aria-busy={pending}><Stack spacing={1.5}>
            <AppTextField type="password" name="password" label="現在のパスワード" autoComplete="current-password" required disabled={pending} slotProps={{htmlInput:{maxLength:1024}}}/>
            <AppButton type="submit" loading={pending}>{view.stage==='propose'?'本人確認して根拠の提案を記録':'本人確認して独立確認を記録'}</AppButton>
          </Stack></Box>:view.stage!=='selected'?<Alert severity="info">現在の状態ではパスワードで本人確認して処理できません。</Alert>:null}
      </Stack></PageSection>
      <AppButton href={path} variant="outlined">根拠の担当一覧へ戻る</AppButton>
    </Stack>
  </PageBody></PageLayout>;
}
