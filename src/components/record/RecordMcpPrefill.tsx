'use client';

import { useState } from 'react';
import { Alert, Box, Button, Collapse, Stack, TextField, Typography } from '@/components/ui/mui';
import type { FormAnswers, FormItem } from '@/hooks/recordForm/types';
import type { RecordPrefill } from '../../../supabase/functions/_shared/record-prefill-candidate';

export function RecordMcpPrefill({template,answers,review,apply,disabled}:{
  template:FormItem[];answers:FormAnswers;
  review:(raw:unknown)=>RecordPrefill;apply:(raw:unknown)=>void;disabled:boolean;
}) {
  const [open,setOpen]=useState(false);
  const [raw,setRaw]=useState('');
  const [candidate,setCandidate]=useState<RecordPrefill|null>(null);
  const [error,setError]=useState('');
  const [applied,setApplied]=useState(false);
  const renderValue=(v:unknown)=>v===undefined?'未入力':Array.isArray(v)?v.join('、'):typeof v==='boolean'?v?'実施':'未実施':String(v);
  function inspect(){
    try{
      if(raw.length>250000)throw new Error('入力候補が大きすぎます。');
      const json:unknown=JSON.parse(raw);
      const value=json&&typeof json==='object'&&'candidate' in json?json.candidate:json;
      setCandidate(review(value));setError('');
    }
    catch(e){setCandidate(null);setError(e instanceof SyntaxError?'入力候補JSONを確認してください。':e instanceof Error?e.message:'入力候補を確認できません。');}
  }
  function adopt(){
    if(disabled||!candidate)return;
    try{apply(candidate);setRaw('');setCandidate(null);setApplied(true);setOpen(false);setError('');}
    catch(e){setError(e instanceof SyntaxError?'入力候補JSONを確認してください。':e instanceof Error?e.message:'入力候補を確認できません。');}
  }
  return <Box sx={{pb:1,borderBottom:1,borderColor:'divider'}}>
    {applied&&<Alert severity="info">入力候補を反映しました。日時・担当・区間・交通費等を確認して通常の保存・送信を行ってください。</Alert>}
    {!applied&&<Button variant="text" onClick={()=>setOpen(!open)} aria-expanded={open}>AIの入力候補を確認</Button>}
    <Collapse in={open}>
      <Stack spacing={2} mt={1}>
        <Typography variant="body2">MCPが返した入力候補JSONを貼り付けます。本人の確認後に入力欄へ反映します。正式保存・提出は通常の操作で行います。</Typography>
        <TextField label="入力候補JSON" multiline minRows={3} maxRows={8} value={raw} slotProps={{htmlInput:{maxLength:250000}}} onChange={event=>{setRaw(event.target.value);setCandidate(null);setError('');}} />
        <Button onClick={inspect} disabled={!raw.trim()||disabled}>候補を確認</Button>
        {error&&<Alert severity="warning">{error}</Alert>}
        {candidate&&<Stack spacing={1}>
          {Object.entries(candidate.answers).map(([id,value])=>{
            const field=template.find(f=>f.id===id)??template.find(f=>f.id+'_detail'===id);
            return <Box key={id} sx={{borderBottom:1,borderColor:'divider',pb:1}}>
              <Typography fontWeight={500}>{field?.label??id}{id.endsWith('_detail')?'（補足）':''}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{overflowWrap:'anywhere'}}>現在: {renderValue(answers[id])}</Typography>
              <Typography sx={{overflowWrap:'anywhere'}}>候補: {renderValue(value)}</Typography>
            </Box>;
          })}
          <Button variant="contained" disabled={disabled} onClick={adopt}>未保存の入力候補として反映</Button>
        </Stack>}
      </Stack>
    </Collapse>
  </Box>;
}
