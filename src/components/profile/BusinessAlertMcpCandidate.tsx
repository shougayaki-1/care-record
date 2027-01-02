'use client';
import {useState} from 'react';
import { Alert, Box, Collapse, Stack, Typography } from '@/components/ui/mui';
import { AppButton, AppTextField } from '@/components/ui';
import { inspectAlertCandidate, type AlertPreferences } from '@/features/mcp/settingsCandidate';
type Plan=ReturnType<typeof inspectAlertCandidate>;
const labels={enabled:'受け取り',frequency:'頻度',pending_reports:'未承認の記録',unassigned_shifts:'未割当のシフト'} as const;
export function BusinessAlertMcpCandidate({organizationId,current,disabled,onAdopt}:{organizationId:string;current:AlertPreferences;disabled:boolean;onAdopt:(raw:string)=>void}){
  const [open,setOpen]=useState(false),[raw,setRaw]=useState(''),[plan,setPlan]=useState<Plan|null>(null),[error,setError]=useState('');
  const label=(value:unknown)=>value==='weekly'?'毎週':value==='daily'?'毎日':value?'有効':'停止';
  function inspect(){try{setPlan(inspectAlertCandidate(raw,organizationId,current));setError('');}catch{setPlan(null);setError('現在の本人設定または事業所が候補と一致しません。');}}
  function adopt(){try{onAdopt(raw);setOpen(false);setRaw('');setPlan(null);setError('');}catch{setPlan(null);setError('現在の設定を再確認してください。');}}
  return <Box>
    <AppButton variant="outlined" intent="secondary" aria-expanded={open} onClick={()=>setOpen(!open)}>AIの通知設定候補を確認</AppButton>
    <Collapse in={open}><Stack spacing={1.5} mt={2}>
      <Typography variant="body2">通知の有効化・停止・頻度の単純な変更は下の設定から直接できます。複数の希望条件をAIで比較した場合、作成された候補JSONを貼り付けます。</Typography>
      <AppTextField label="通知設定候補JSON" multiline minRows={3} maxRows={6} value={raw} disabled={disabled} onChange={e=>{setRaw(e.target.value);setPlan(null);setError('');}} slotProps={{htmlInput:{maxLength:250000}}}/>
      <AppButton variant="outlined" disabled={disabled||!raw.trim()} onClick={inspect}>差分を確認</AppButton>
      {error&&<Alert severity="warning">{error}</Alert>}
      {plan&&<Stack spacing={1}>
        {plan.changes.length===0&&<Typography>変更はありません。</Typography>}
        {plan.changes.map(row=><Typography key={row.key}>{labels[row.key]}：{label(row.before)} → {label(row.after)}</Typography>)}
        <Typography variant="body2">通知の配信成功や外部AIによる定期点検の許可を確認するものではありません。</Typography>
        <AppButton disabled={disabled||!plan.changes.length} onClick={adopt}>未保存の通知設定に反映</AppButton>
      </Stack>}
    </Stack></Collapse>
  </Box>;
}
