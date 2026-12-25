'use client';
import Link from 'next/link';
import { useActionState } from 'react';
import { AppButton, AppTextField, InnerPageHeader, PageBody, PageLayout, SectionCard } from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import type { OrdinaryPayrollActionReply, OrdinaryPayrollView } from '@/features/attendance-v2/ordinary-payroll/ordinaryPayrollWeb';

export type PayrollActions = (operation:'confirm'|'issue'|'retrieve',form:FormData)=>Promise<OrdinaryPayrollActionReply>;
type Outcome=Exclude<OrdinaryPayrollActionReply['status'],'download'>|'download-started'|'idle';
const jp=new Intl.NumberFormat('ja-JP');
const labels={review:'通常勤務の算定根拠を確認',finalize:'検証用の総支給明細を確定',release:'検証用CSVの発行を承認'};
const message={
  reviewed:'独立確認を記録しました。確定もCSV発行もまだ行っていません。',
  finalized:'検証用の総支給明細を確定しました。CSV発行は別の承認が必要です。',
  released:'検証用CSVの発行を承認しました。CSVはまだ発行していません。',
  issued:'検証用CSVの発行を記録しました。取得には別の権限が必要です。',
  'download-started':'検証用CSVのダウンロードを開始しました。',
  held:'状態が変わったか、必要な証跡が不足しています。現在の状態を確認してください。',
  denied:'この操作は利用できません。権限と現在の状態を確認してください。',
  unknown:'結果を確認できません。操作を繰り返す前に、現在の状態を担当者と確認してください。',
};
function download(csv:string) {
  const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
  try {
    const a=document.createElement('a');
    a.href=url;
    a.download='care-record-ordinary-payroll-verification.csv';
    a.click();
  } finally { window.setTimeout(()=>URL.revokeObjectURL(url),1000); }
}
export function OrdinaryPayrollWorkspace({view,action,revisionHref,adjustmentHref,trialHref}:Readonly<{
  view:OrdinaryPayrollView;action?:PayrollActions;revisionHref?:string;adjustmentHref?:string;trialHref?:string;
}>) {
  const [state,submit,pending]=useActionState<Outcome,FormData>(async (prior,form)=>{
    if (!action || prior!=='idle') return prior;
    const op=form.get('operation');
    if (op!=='confirm' && op!=='issue' && op!=='retrieve') return 'denied';
    try {
      const result=await action(op,form);
      if (result.status!=='download') return result.status;
      download(result.csv);
      return 'download-started';
    } catch { return 'unknown'; }
  },'idle');
  const history=view.status==='historical';
  const current=view.status==='finalized' || view.status==='unfinalized' ? view:null;
  const amount=history?view:current?.amount;
  const fail=state==='unknown' || state==='held' || state==='denied';
  return <PageLayout>
    <InnerPageHeader title="通常勤務の控除前総支給" titleComponent="h1" />
    <PageBody maxWidth="sm">
      <Stack spacing={2}>
        <Alert severity="info">合成データの検証専用です。正式な給与、外部送信、税・社会保険の控除には使えません。</Alert>
        {view.status==='held'
          ? <Alert severity="warning">月締め、単価、通常勤務の確認、または権限が揃っていません。金額をゼロとして扱いません。</Alert>
          : <SectionCard><Stack spacing={2}>
            <Typography component="h2" variant="h6">{view.periodStart.slice(0,7)}（日本時間）</Typography>
            {history ? <Alert severity="warning">旧確定版です。最新の明細やCSVとしては使えません。</Alert>:null}
            {current?.status==='unfinalized'?<Alert severity="info">未確定です。CSVは発行できません。</Alert>:null}
            {amount ? <Box component="dl" sx={{display:'grid',gridTemplateColumns:{xs:'1fr',sm:'auto minmax(0,1fr)'},
              columnGap:2,rowGap:1,m:0,'& dd':{m:0,overflowWrap:'anywhere'}}}>
              <Typography component="dt">確定実働</Typography><Typography component="dd">{jp.format(amount.confirmedWorkedSeconds)} 秒</Typography>
              <Typography component="dt">通常時給</Typography><Typography component="dd">{jp.format(amount.hourlyYen)} 円 / 時間</Typography>
              <Typography component="dt">控除前総支給</Typography><Typography component="dd">{jp.format(amount.grossYen)} 円</Typography>
              <Typography component="dt">勤怠締め版</Typography><Typography component="dd">{view.attendanceCloseVersion}</Typography>
              <Typography component="dt">時給設定版</Typography><Typography component="dd">{view.rateRevision}</Typography>
            </Box>:<Typography variant="body2">この操作権限では給与明細を表示しません。</Typography>}
          </Stack></SectionCard>}
        {trialHref ? <Typography><Link href={trialHref} prefetch={false}>仮の時給で比較する（非保存）</Link></Typography> : null}
        {revisionHref ? <Typography><Link href={revisionHref} prefetch={false}>訂正後の明細と差額を比較</Link></Typography> : null}
        {adjustmentHref ? <Typography><Link href={adjustmentHref} prefetch={false}>検証用差額CSVの操作へ</Link></Typography> : null}
        {state!=='idle' ? <>
          <Alert severity={fail?'warning':'success'} role={fail?'alert':'status'}>{message[state]}</Alert>
          {state!=='unknown'?<AppButton onClick={()=>window.location.reload()}>状態を読み直す</AppButton>:null}
        </>:action && current ? <Stack spacing={2}>
          {current.stage && !current.canConfirm ? <Alert severity="info">パスワードによる本人確認を利用できないか、操作期限が過ぎています。</Alert>:null}
          {current.stage && current.canConfirm ? <Box component="form" action={submit} aria-busy={pending}>
            <input type="hidden" name="operation" value="confirm" />
            <Stack spacing={1.5}>
              <AppTextField type="password" name="password" autoComplete="current-password" label="現在のパスワード"
                required disabled={pending} slotProps={{htmlInput:{maxLength:1024}}} />
              <AppButton type="submit" loading={pending}>{labels[current.stage]}</AppButton>
            </Stack>
          </Box>:null}
          {current.canIssue?<Box component="form" action={submit} aria-busy={pending}>
            <input type="hidden" name="operation" value="issue" />
            <AppButton type="submit" loading={pending}>検証用CSVを発行</AppButton>
          </Box>:null}
          {current.canRetrieve?<Box component="form" action={submit} aria-busy={pending}>
            <input type="hidden" name="operation" value="retrieve" />
            <AppButton type="submit" loading={pending}>発行済みの検証用CSVを取得</AppButton>
          </Box>:null}
        </Stack>:null}
      </Stack>
    </PageBody>
  </PageLayout>;
}
