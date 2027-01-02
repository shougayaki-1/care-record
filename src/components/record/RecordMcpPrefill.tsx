'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { Alert, Box, Button, Collapse, Stack, TextField, Typography } from '@/components/ui/mui';
import type { FormAnswers, FormItem, ActualStaffInput, TravelExpense } from '@/hooks/recordForm/types';
import type { RecordPrefill, RecordPrefillMeta } from '../../../supabase/functions/_shared/record-prefill-candidate';

type MetaPreviewContext={
  startDateTime:string; endDateTime:string; serviceTime:string; travelTime:string; actualServiceTypeId:string;
  actualStaffs:ActualStaffInput[]; travelExpenses:Record<string,TravelExpense>; staffNamesById:ReadonlyMap<string,string>;
  serviceTypes:Array<{id:string;name:string}>; staffRoles:Array<{id:string;name:string}>;
};
function metaRows(meta:RecordPrefillMeta,current:MetaPreviewContext){
  const rows:Array<{label:string;before:string;after:string}>=[];
  const staffLabel=(id:string)=>`${current.staffNamesById.get(id)??'名簿で確認できないスタッフ'} (${id})`;
  const roleLabel=(id:string|null)=>id?current.staffRoles.find(x=>x.id===id)?.name??id:'未設定';
  const serviceLabel=(id:string|null)=>id?current.serviceTypes.find(x=>x.id===id)?.name??id:'未設定';
  const staffList=(staffs:ActualStaffInput[])=>staffs.map(s=>staffLabel(s.staff_id)+'／'+roleLabel(s.staff_role_id)).join('、')||'未設定';
  if(meta.start_at&&meta.end_at){
    rows.push({label:'開始日時',before:current.startDateTime,after:meta.start_at},{label:'終了日時',before:current.endDateTime,after:meta.end_at});
  }
  if(meta.service_time_hours!==undefined)rows.push({label:'サービス提供時間',before:current.serviceTime,after:String(meta.service_time_hours)+'時間'});
  if(meta.travel_time_hours!==undefined)rows.push({label:'移動時間',before:current.travelTime,after:String(meta.travel_time_hours)+'時間'});
  if(meta.actual_service_type_id!==undefined)rows.push({label:'サービス種別',before:serviceLabel(current.actualServiceTypeId),after:serviceLabel(meta.actual_service_type_id)});
  if(meta.actual_staffs)rows.push({label:'担当スタッフ・役割',before:staffList(current.actualStaffs),after:staffList(meta.actual_staffs)});
  const methods={car:'自家用車',public_transport:'公共交通',other:'その他',none:'なし'};
  for(const expense of meta.travel_expenses??[]){
    const old=current.travelExpenses[expense.staff_id];
    rows.push({label:'交通費 '+staffLabel(expense.staff_id),before:old?methods[old.method]+' '+(old.amountYen||'未入力'):'未入力',after:methods[expense.method]+' '+(expense.amount_yen===null?'未入力':expense.amount_yen+'円')});
  }
  return rows;
}

export function RecordMcpPrefill({template,answers,review,apply,verify,disabled,currentMeta}:{
  template:FormItem[];answers:FormAnswers;
  review:(raw:unknown)=>RecordPrefill;apply:(raw:unknown)=>void;verify?:(candidate:RecordPrefill)=>Promise<void>;disabled:boolean;currentMeta?:MetaPreviewContext;
}) {
  const [open,setOpen]=useState(false);
  const [raw,setRaw]=useState('');
  const [candidate,setCandidate]=useState<RecordPrefill|null>(null);
  const [error,setError]=useState('');
  const [applied,setApplied]=useState(false);
  const [verifying,setVerifying]=useState(false);
  const live=useRef(false),locked=useRef(false),latestApply=useRef(apply);
  useLayoutEffect(()=>{latestApply.current=apply;},[apply]);
  useLayoutEffect(()=>{live.current=true;return()=>{live.current=false;};},[]);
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
  async function adopt(){
    if(disabled||!candidate||locked.current)return;
    locked.current=true;setVerifying(true);
    const session=captureWorkspaceSession();
    try{
      const checked=review(candidate);
      if(verify)await verify(checked);
      if(!live.current||session.aborted)return;
      latestApply.current(checked);setRaw('');setCandidate(null);setApplied(true);setOpen(false);setError('');
    }
    catch(e){if(live.current&&!session.aborted)setError(e instanceof SyntaxError?'入力候補JSONを確認してください。':e instanceof Error?e.message:'入力候補を確認できません。');}
    finally{locked.current=false;if(live.current)setVerifying(false);}
  }
  return <Box sx={{pb:1,borderBottom:1,borderColor:'divider'}}>
    {applied&&<Alert severity="info">入力候補を反映しました。日時・担当・区間・交通費等を確認して通常の保存・送信を行ってください。</Alert>}
    {!applied&&<Button variant="text" onClick={()=>setOpen(!open)} aria-expanded={open}>AIの入力候補を確認</Button>}
    <Collapse in={open}>
      <Stack spacing={2} mt={1}>
        <Typography variant="body2">AIとの会話で「入力候補JSONだけをコピーできる形で表示して」と依頼し、ここに貼り付けます。反映後は通常どおり保存・提出します。</Typography>
        <TextField label="入力候補JSON" multiline minRows={3} maxRows={8} value={raw} disabled={verifying} slotProps={{htmlInput:{maxLength:250000}}} onChange={event=>{setRaw(event.target.value);setCandidate(null);setError('');}} />
        <Button onClick={inspect} disabled={!raw.trim()||disabled||verifying}>候補を確認</Button>
        {error&&<Alert severity="warning">{error}</Alert>}
        {candidate&&<Stack spacing={1}>
          {candidate.target_shift_id&&<Typography variant="body2">対象シフト: {candidate.target_shift_id}{candidate.target_segment_id?' ／ 区間: '+candidate.target_segment_id:''}</Typography>}
          {candidate.meta&&currentMeta&&metaRows(candidate.meta,currentMeta).map(row=><Box key={row.label} sx={{borderBottom:1,borderColor:'divider',pb:1}}>
            <Typography fontWeight={500}>{row.label}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{overflowWrap:'anywhere'}}>現在: {row.before}</Typography>
            <Typography sx={{overflowWrap:'anywhere'}}>候補: {row.after}</Typography>
          </Box>)}
          {Object.entries(candidate.answers).map(([id,value])=>{
            const field=template.find(f=>f.id===id)??template.find(f=>f.id+'_detail'===id);
            return <Box key={id} sx={{borderBottom:1,borderColor:'divider',pb:1}}>
              <Typography fontWeight={500}>{field?.label??id}{id.endsWith('_detail')?'（補足）':''}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{overflowWrap:'anywhere'}}>現在: {renderValue(answers[id])}</Typography>
              <Typography sx={{overflowWrap:'anywhere'}}>候補: {renderValue(value)}</Typography>
            </Box>;
          })}
          <Button variant="contained" disabled={disabled||verifying||Boolean(candidate.meta&&!currentMeta)} onClick={()=>void adopt()}>未保存の入力候補として反映</Button>
        </Stack>}
      </Stack>
    </Collapse>
  </Box>;
}
