'use client';
import { useState } from 'react';
import { Alert, Box, Collapse, Stack, Typography } from '@/components/ui/mui';
import { AppButton, AppTextField, CheckboxGroupField } from '@/components/ui';
import { McpComparisonSource } from '@/features/mcp/McpComparisonSource';
import { distinctLabel } from '@/features/attendance/settings';
import { assignmentComparisonSource, inspectAssignmentCandidate } from '@/features/mcp/settingsCandidate';

type Context = Parameters<typeof inspectAssignmentCandidate>[1];
type Plan = ReturnType<typeof inspectAssignmentCandidate>;
export function AssignmentMcpCandidate({ context, disabled, onAdopt }: {context:Context;disabled:boolean;onAdopt:(raw:string)=>void}) {
  const [open,setOpen]=useState(false),[raw,setRaw]=useState(''),[plan,setPlan]=useState<Plan|null>(null),[error,setError]=useState('');
  const [selected,setSelected]=useState<string[]>([]);
  let source:ReturnType<typeof assignmentComparisonSource>|null=null;
  if(!disabled){try{source=assignmentComparisonSource(context,selected);}catch{/* incomplete current values remain unavailable */}}
  const amount=(row:{cost:number|null}|null)=>row===null?'担当なし':row.cost===null?'担当・交通費未設定':`担当・${row.cost.toLocaleString()}円`;
  function inspect(){
    try{setPlan(inspectAssignmentCandidate(raw,context));setError('');}catch{setPlan(null);setError('候補が現在の担当全件・交通費または対象と一致しません。再確認してください。');}
  }
  function adopt(){
    try{onAdopt(raw);setPlan(null);setRaw('');setOpen(false);setError('');}
    catch{setPlan(null);setError('現在の設定を確認し直してください。');}
  }
  return <Box sx={{borderBottom:1,borderColor:'divider',pb:2,mb:2}}>
    <AppButton intent="secondary" variant="outlined" onClick={()=>setOpen(!open)} aria-expanded={open}>AIの担当候補を確認</AppButton>
    <Collapse in={open}><Stack spacing={1.5} mt={2}>
      <Typography variant="body2">少数の変更は下の担当欄で直接編集できます。複数の変更をAIで比較するときだけ現在値をコピーし、作成された候補を貼り付けます。</Typography>
      <McpComparisonSource source={source} disabled={disabled}>
        <CheckboxGroupField label="比較する職員（任意・選択したIDのみ追加）" options={context.staff} value={selected}
          onChange={setSelected} getOptionLabel={staff=>distinctLabel(staff,context.staff)} getOptionValue={staff=>staff.id} disabled={disabled}/>
      </McpComparisonSource>
      <AppTextField label="担当候補JSON" multiline minRows={3} maxRows={8} value={raw} disabled={disabled} onChange={e=>{setRaw(e.target.value);setPlan(null);setError('');}} slotProps={{htmlInput:{maxLength:250000}}}/>
      <AppButton variant="outlined" disabled={disabled||!raw.trim()} onClick={inspect}>差分を確認</AppButton>
      {error&&<Alert severity="warning">{error}</Alert>}
      {plan&&<Stack spacing={1}>
        {plan.changes.length===0&&<Typography>変更はありません。</Typography>}
        {plan.changes.map(row=><Box key={row.staffId}><Typography fontWeight={500}>{row.name}</Typography><Typography variant="body2">{amount(row.before)} → {amount(row.after)}</Typography></Box>)}
        <AppButton disabled={disabled||!plan.changes.length} onClick={adopt}>未保存の担当設定に反映</AppButton>
      </Stack>}
    </Stack></Collapse>
  </Box>;
}
