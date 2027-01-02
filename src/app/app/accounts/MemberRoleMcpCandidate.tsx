'use client';
import {useState} from 'react';
import {Alert,Box,Collapse,Stack,Typography} from '@/components/ui/mui';
import {AppButton,AppTextField} from '@/components/ui';
import {inspectAccountRoleCandidate} from '@/features/mcp/settingsCandidate';
type Context=Parameters<typeof inspectAccountRoleCandidate>[1];
type Plan=ReturnType<typeof inspectAccountRoleCandidate>;
export function MemberRoleMcpCandidate({context,disabled,onAdopt}:{context:Context;disabled:boolean;onAdopt:(raw:string)=>void}){
 const [open,setOpen]=useState(false),[raw,setRaw]=useState(''),[plan,setPlan]=useState<Plan|null>(null),[error,setError]=useState('');
 function inspect(){try{setPlan(inspectAccountRoleCandidate(raw,context));setError('');}catch{setPlan(null);setError('対象、現在のロール、または許可された種類が候補と一致しません。');}}
 function adopt(){try{onAdopt(raw);setOpen(false);setRaw('');setPlan(null);setError('');}catch{setPlan(null);setError('現在のロールを確認し直してください。');}}
 return <Box sx={{borderTop:1,borderColor:'divider',mt:2,pt:2}}>
 <AppButton intent="secondary" variant="outlined" aria-expanded={open} onClick={()=>setOpen(!open)}>AIのロール候補を確認</AppButton>
 <Collapse in={open}><Stack spacing={1.5} mt={2}>
 <AppTextField label="ロール候補JSON" multiline minRows={3} maxRows={6} value={raw} disabled={disabled} onChange={e=>{setRaw(e.target.value);setPlan(null);setError('');}} slotProps={{htmlInput:{maxLength:250000}}}/>
 <AppButton variant="outlined" disabled={disabled||!raw.trim()} onClick={inspect}>差分を確認</AppButton>
 {error&&<Alert severity="warning">{error}</Alert>}
 {plan&&<Stack spacing={1}>{plan.changes.map(row=><Typography key={row.id}>{row.operation==='add'?'追加':'解除'}：{row.name}</Typography>)}
 <AppButton disabled={disabled||!plan.changes.length} onClick={adopt}>未保存のロール選択に反映</AppButton></Stack>}
 </Stack></Collapse></Box>;
}
