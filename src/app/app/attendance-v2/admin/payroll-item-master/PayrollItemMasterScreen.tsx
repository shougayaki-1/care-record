'use client';
import {useActionState} from 'react';
import {AppButton,AppTextField,InnerPageHeader,PageBody,PageLayout,SectionCard} from '@/components/ui';
import {Alert,Box,Stack,Typography} from '@/components/ui/mui';
import {confirmedFinalYenCeiling,finalYenCeilingDescription} from '@/features/attendance-v2/payroll-policy/amountRounding';
import type {PayrollItemMasterCard,PayrollItemMasterReply,PayrollItemMasterView} from './payrollItemMasterWeb';

const path='/app/attendance-v2/admin/payroll-item-master';
const labels={propose:'支給項目マスターを提案',confirm:'別担当者の提案を独立確認',selected:'選択・確認済み（給与計算は未実施）'};
const kind={'base-pay':'基本給',allowance:'手当','statutory-premium':'法定割増項目',expense:'実費'};
const units={month:'月',day:'日',hour:'時間',visit:'訪問',shift:'勤務',fixed:'固定',distance:'距離','actual-cost':'実費'};
const basis={include:'算入する（確認資料）',exclude:'算入しない（確認資料）','not-applicable':'対象外'};
const credit={none:'法定額に充当しない','eligible-with-basis':'充当候補・別根拠あり'};
const stack={'not-applicable':'対象外',coexist:'併給','max-fixed':'固定最大',priority:'優先順位','ordered-multiply':'乗算順序'};
const warning='確認資料に基づく規程・項目版の登録です。給与額、法的適用、法定不足、丸めの実行、支払い・出力は別工程です。';
function details(v:PayrollItemMasterCard){return <Stack spacing={1}>
 <Typography component="h2" variant="subtitle1">{v.workerLabel}：{labels[v.stage]}</Typography>
 <Typography>対象期間：{v.from} から {v.until} の前日まで（日本時間）</Typography>
 <Typography>{v.replacesPrior?'適用版を明示変更（旧版を保持）':'新規マスター'}</Typography>
</Stack>;}
export function PayrollItemMasterList({tasks}:Readonly<{tasks:readonly PayrollItemMasterCard[]}>){
 return <PageLayout><InnerPageHeader title="支給項目マスターの担当案件" titleComponent="h1"/><PageBody maxWidth="md"><Stack spacing={2}>
  <Alert severity="info">{warning}</Alert>
  {tasks.map(v=><SectionCard key={v.caseId}><Stack spacing={2}>{details(v)}<AppButton href={path+'/'+v.caseId}>対象案件を開く</AppButton></Stack></SectionCard>)}
  <AppButton href="/app/attendance-v2" variant="outlined">勤怠・給与に戻る</AppButton>
 </Stack></PageBody></PageLayout>;
}
export type PayrollItemMasterAction=(form:FormData)=>Promise<PayrollItemMasterReply>;
export function PayrollItemMasterScreen({view,action}:Readonly<{view:PayrollItemMasterView;action?:PayrollItemMasterAction}>){
 const [out,submit,pending]=useActionState<PayrollItemMasterReply|null,FormData>(async(prev,form)=>{
  if(prev)return prev;if(!action)return {status:'held'};
  try{return await action(form);}catch{return {status:'unknown'};}
 },null);
 return <PageLayout><InnerPageHeader title="給与契約の支給項目マスター" titleComponent="h1"/><PageBody maxWidth="md"><Stack spacing={2}>
 <Alert severity="info">{warning}</Alert>
 <SectionCard><Stack spacing={2}>{details(view)}
  {view.roundingMode===confirmedFinalYenCeiling?<Typography>{finalYenCeilingDescription}</Typography>:
    <Typography>終端丸め：{view.roundingMode==='none'?'無丸め':'規程参照あり（適用保留）'}。日次・途中では丸めません。</Typography>}
  <Box component="ul" sx={{m:0,pl:2}}>
   {view.items.map((i,index)=><Box component="li" key={index} sx={{mb:1.5}}>
    <Typography fontWeight={600}>{i.label}（{kind[i.kind]}・{units[i.valuationUnit]}）</Typography>
    <Typography color="text.secondary" variant="body2">割増基礎：{basis[i.basisTreatment]}／法定額：{credit[i.creditTreatment]}／併給：{stack[i.stackingMode]}{i.stackingGroupOrdinal?'（グループ '+i.stackingGroupOrdinal+'）':''}{i.stackingOrder?'・順序 '+i.stackingOrder:''}</Typography>
   </Box>)}
  </Box>
  <Typography color="text.secondary" variant="body2">項目名称ではなく、別途確認した根拠資料で分類します。項目金額や法定必要額はここで決定しません。</Typography>
  {out?.status==='proposed'?<Alert severity="success" role="status">提案を記録しました。別担当者の独立確認を待っています。</Alert>:
   out?.status==='selected'?<Alert severity="success" role="status">マスター版を記録しました。給与計算は実行していません。</Alert>:
   out?.status==='unknown'?<Alert severity="warning">結果不明です。同じ操作を繰り返さず、案件の状態を確認してください。</Alert>:
   out?.status==='held'?<Alert severity="warning">現在の範囲・権限・版または根拠資料を確認してください。</Alert>:
   action&&view.canConfirm?<Box component="form" action={submit} aria-busy={pending}><Stack spacing={1.5}>
    <AppTextField type="password" name="password" label="現在のパスワード" autoComplete="current-password" required disabled={pending} slotProps={{htmlInput:{maxLength:1024}}}/>
    <AppButton type="submit" loading={pending}>{view.stage==='propose'?'本人確認して提案を記録':'本人確認して独立確認を記録'}</AppButton>
   </Stack></Box>:view.stage!=='selected'?<Alert severity="info">パスワードによる本人確認が利用できないため、操作できません。</Alert>:null}
  <AppButton href={path} variant="outlined">担当案件に戻る</AppButton>
 </Stack></SectionCard>
 </Stack></PageBody></PageLayout>;
}
