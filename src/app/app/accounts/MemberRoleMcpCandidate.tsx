'use client';
import {useState} from 'react';
import {Alert,Box,Collapse,Stack,Typography} from '@/components/ui/mui';
import {AppButton,AppTextField,CheckboxGroupField} from '@/components/ui';
import {McpComparisonSource} from '@/features/mcp/McpComparisonSource';
import {distinctLabel} from '@/features/attendance/settings';
import {inspectAccountRoleCandidate,roleComparisonSource} from '@/features/mcp/settingsCandidate';
type Context=Parameters<typeof inspectAccountRoleCandidate>[1];
type Plan=ReturnType<typeof inspectAccountRoleCandidate>;
export function MemberRoleMcpCandidate({context,disabled,onAdopt,canInspectRoles=false}:{context:Context;disabled:boolean;onAdopt:(raw:string)=>void;canInspectRoles?:boolean}){
 const [open,setOpen]=useState(false),[raw,setRaw]=useState(''),[plan,setPlan]=useState<Plan|null>(null),[error,setError]=useState('');
 const [selected,setSelected]=useState<string[]>([]);
 const eligible=context.availableRoles.filter(role=>!role.is_dangerous);
 let source:ReturnType<typeof roleComparisonSource>|null=null;
 if(!disabled){try{source=roleComparisonSource(context,selected);}catch{/* unsupported target remains unavailable */}}
 function inspect(){try{setPlan(inspectAccountRoleCandidate(raw,context));setError('');}catch{setPlan(null);setError('対象、現在のロール、または許可された種類が候補と一致しません。');}}
 function adopt(){try{onAdopt(raw);setOpen(false);setRaw('');setPlan(null);setError('');}catch{setPlan(null);setError('現在のロールを確認し直してください。');}}
 return <Box sx={{borderTop:1,borderColor:'divider',mt:2,pt:2}}>
 <AppButton intent="secondary" variant="outlined" aria-expanded={open} onClick={()=>setOpen(!open)}>AIのロール候補を確認</AppButton>
 <Collapse in={open}><Stack spacing={1.5} mt={2}>
 <Typography variant="body2">少数の変更は上のロール選択で直接行えます。比較が必要なときだけ現在値をコピーし、作成された候補を貼り付けます。</Typography>
 <McpComparisonSource source={source} disabled={disabled}>
   <CheckboxGroupField label="比較する通常ロール（任意）" options={eligible} value={selected} onChange={setSelected}
     getOptionLabel={role=>distinctLabel(role,context.availableRoles)} getOptionValue={role=>role.id} disabled={disabled}/>
   {canInspectRoles&&selected.map(id=><AppButton key={id} variant="text" intent="secondary" href={'/app/settings/roles?role='+encodeURIComponent(id)} target="_blank" rel="noopener noreferrer">{distinctLabel(eligible.find(r=>r.id===id)??{id,name:'対象ロール'},context.availableRoles)}の権限内容を確認</AppButton>)}
 </McpComparisonSource>
 <AppTextField label="ロール候補JSON" multiline minRows={3} maxRows={6} value={raw} disabled={disabled} onChange={e=>{setRaw(e.target.value);setPlan(null);setError('');}} slotProps={{htmlInput:{maxLength:250000}}}/>
 <AppButton variant="outlined" disabled={disabled||!raw.trim()} onClick={inspect}>差分を確認</AppButton>
 {error&&<Alert severity="warning">{error}</Alert>}
 {plan&&<Stack spacing={1}>
 <Typography variant="body2">変更するのはロールの付与・解除です。対象ロールの業務別権限と、他の付与済みロールによる権限も確認してください。AI案は実際の権限差分を取得していません。</Typography>
 {plan.changes.map(row=><Box key={row.id}>
   <Typography>{row.operation==='add'?'追加':'解除'}：{row.name}</Typography>
   {canInspectRoles&&<AppButton variant="text" intent="secondary" href={'/app/settings/roles?role='+encodeURIComponent(row.id)} target="_blank" rel="noopener noreferrer">権限内容を確認</AppButton>}
 </Box>)}
 {!canInspectRoles&&<Typography variant="body2">ロール詳細の閲覧権限がない場合は、内容を確認できる担当者と認識を合わせてから変更してください。</Typography>}
 <AppButton disabled={disabled||!plan.changes.length} onClick={adopt}>未保存のロール選択に反映</AppButton></Stack>}
 </Stack></Collapse></Box>;
}
