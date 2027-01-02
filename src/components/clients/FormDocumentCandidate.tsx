'use client';

import { useState } from 'react';
import { Alert, Box, Button, Checkbox, Collapse, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@/components/ui/mui';
import type { FormItem } from '@/constants/formTemplates';
import { parseFormDocumentCandidate, planDocumentForm, type CandidateField, type FormDocumentCandidate as Candidate } from '../../../supabase/functions/_shared/form-document-candidate';

const typeLabels:Record<CandidateField['type'],string>={text:'自由記述',number:'数値',checkbox:'チェック',time:'時刻',select:'単一選択',section:'見出し',multicheckbox:'複数選択'};
export function FormDocumentCandidate({base, disabled, unregistered, onSave}:{
  base:FormItem[]; disabled:boolean; unregistered?:boolean;
  onSave:(items:FormItem[])=>Promise<boolean>;
}) {
  const [open,setOpen]=useState(false);
  const [raw,setRaw]=useState('');
  const [candidate,setCandidate]=useState<Candidate|null>(null);
  const [selected,setSelected]=useState<number[]>([]);
  const [error,setError]=useState('');
  const [saving,setSaving]=useState(false);
  const [uncertain,setUncertain]=useState(false);
  const [editing,setEditing]=useState<{index:number;field:CandidateField}|null>(null);
  const plan=candidate?planDocumentForm(candidate,base):[];
  const change=()=>{try {
    if(raw.length>250000)throw new Error('候補が大きすぎます。');
    const json:unknown=JSON.parse(raw);
    const val=parseFormDocumentCandidate(json&&typeof json==='object'&&'candidate' in json?json.candidate:json);
    setCandidate(val);setSelected([]);setEditing(null);setError('');
  }catch{setCandidate(null);setError('候補JSONの型・選択肢・根拠箇所を確認してください。');}};
  function applyEdit(){if(!editing||!candidate)return;try{const next=parseFormDocumentCandidate({...candidate,rows:candidate.rows.map((row,i)=>i===editing.index&&row.kind==='question'?{...row,field:editing.field}:row)});setCandidate(next);setSelected([]);setEditing(null);setError('');}catch(e){setError(e instanceof Error?e.message:'候補を確認してください。');}}
  async function save() {
    if(disabled||saving||uncertain||editing)return;
    const items=plan.flatMap((p,i)=>selected.includes(i)&&p.status==='append'&&p.row.kind==='question'? [{...p.row.field,id:crypto.randomUUID()}]:[]);
    if(!items.length)return;
    if(base.length+items.length>200){setError('設問数が200件を超えます。');return;}
    setSaving(true);setError('');
    try {if(await onSave(items)){setCandidate(null);setSelected([]);setEditing(null);setRaw('');setOpen(false);}else {setUncertain(true);setError('保存を確認できません。対象の最新フォームを再取得してください。');}}
    catch{setUncertain(true);setError('保存を確認できません。再送信せず対象のフォームを再確認してください。');}
    finally{setSaving(false);}
  }
  return <Box sx={{borderBottom:1,borderColor:'divider',pb:2,mb:2}}>
    <Button variant="outlined" onClick={()=>setOpen(!open)} aria-expanded={open}>帳票から設問候補を確認</Button>
    <Collapse in={open}>
      <Stack spacing={2} mt={2}>
        <Typography variant="body2">AIで作成した設問候補JSONを貼り付けます。固定項目・不明項目は保留し、追加する設問だけを選べます。</Typography>
        {unregistered&&<Typography variant="body2">未登録の利用者には、現在の通常記録で使用する既定フォームを保持した上で追加します。</Typography>}
        <TextField label="設問候補JSON" multiline minRows={3} maxRows={8} value={raw} slotProps={{htmlInput:{maxLength:250000}}} disabled={saving} onChange={e=>{setRaw(e.target.value);setCandidate(null);setSelected([]);setEditing(null);}}/>
        <Button onClick={change} disabled={saving||!raw.trim()} variant="outlined">差分を確認</Button>
        {error&&<Alert severity="warning">{error}</Alert>}
        {candidate&&<Stack spacing={1}>
          {plan.map((p,index)=><Box key={index} sx={{borderBottom:1,borderColor:'divider',pb:1}}>
            {p.status==='append'&&p.row.kind==='question'?<FormControlLabel control={<Checkbox disabled={saving||Boolean(editing)} checked={selected.includes(index)} onChange={e=>setSelected(prev=>e.target.checked?[...prev,index]:prev.filter(i=>i!==index))}/>} label={p.row.field.label}/>:<Typography>{p.row.kind==='question'?p.row.field.label:p.row.label}</Typography>}
            <Typography variant="body2" color="text.secondary">{p.message}　根拠: {p.row.evidence}</Typography>
            {p.row.kind==='question'&&<Typography variant="body2">{typeLabels[p.row.field.type]} ／ {p.row.field.required?'必須':'任意'}{p.row.field.options?' ／ '+p.row.field.options:''}{p.row.field.hasDetail?' ／ 補足欄あり':''}</Typography>}
            {p.row.kind==='question'&&!p.row.existingId&&['append','conflict'].includes(p.status)&&!editing&&<Button size="small" disabled={saving||disabled||uncertain} onClick={()=>{if(p.row.kind==='question')setEditing({index,field:{...p.row.field}});}}>追加候補を編集</Button>}
            {editing?.index===index&&<Stack spacing={1} mt={1}>
              <TextField label="設問名" value={editing.field.label} onChange={e=>setEditing({...editing,field:{...editing.field,label:e.target.value}})}/>
              <TextField select label="回答方式" value={editing.field.type} onChange={e=>{const type=e.target.value as CandidateField['type'];setEditing({...editing,field:{label:editing.field.label,type,required:type==='section'?false:editing.field.required,...(['select','multicheckbox'].includes(type)?{options:editing.field.options??''}:{}),...(['checkbox','select','multicheckbox','number'].includes(type)?{hasDetail:editing.field.hasDetail??false,detailMode:editing.field.detailMode,detailLabel:editing.field.detailLabel}: {})}});}}>
                {Object.entries(typeLabels).map(([value,label])=><MenuItem key={value} value={value}>{label}</MenuItem>)}
              </TextField>
              { editing.field.type!=='section'&&<FormControlLabel label="必須" control={<Checkbox checked={editing.field.required} onChange={e=>setEditing({...editing,field:{...editing.field,required:e.target.checked}})}/>}/>}
              { ['select','multicheckbox'].includes(editing.field.type)&&<TextField label="選択肢（カンマ区切り）" value={editing.field.options??''} onChange={e=>setEditing({...editing,field:{...editing.field,options:e.target.value}})}/>}
              { ['checkbox','select','multicheckbox','number'].includes(editing.field.type)&&<FormControlLabel label="補足欄" control={<Checkbox checked={Boolean(editing.field.hasDetail)} onChange={e=>setEditing({...editing,field:{...editing.field,hasDetail:e.target.checked}})}/>}/>}
              {editing.field.hasDetail&&<><TextField label="補足欄の名前" value={editing.field.detailLabel??''} onChange={e=>setEditing({...editing,field:{...editing.field,detailLabel:e.target.value||undefined}})}/><TextField select label="補足欄の表示条件" value={editing.field.detailMode??'conditional'} onChange={e=>setEditing({...editing,field:{...editing.field,detailMode:e.target.value as CandidateField['detailMode']}})}><MenuItem value="conditional">回答に応じて表示</MenuItem><MenuItem value="always">常に表示</MenuItem></TextField></>}
              <Stack direction="row"><Button onClick={()=>setEditing(null)}>取消</Button><Button variant="outlined" onClick={applyEdit}>候補の差分を更新</Button></Stack>
            </Stack>}
          </Box>)}
          {disabled&&<Alert severity="warning">編集中の設定があります。保存または再読込の後に候補を選択してください。</Alert>}
          <Button variant="contained" disabled={disabled||saving||uncertain||Boolean(editing)||!selected.length} onClick={()=>void save()}>{selected.length}件の設問を追加して保存</Button>
        </Stack>}
      </Stack>
    </Collapse>
  </Box>;
}
