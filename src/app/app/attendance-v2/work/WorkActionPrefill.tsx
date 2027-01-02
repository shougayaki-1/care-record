'use client';
import { useState } from 'react';
import { Stack, Typography } from '@/components/ui/mui';
import { AppButton, AppTextField } from '@/components/ui';
import { parseWorkActionPrefill, type WorkActionPrefill } from '../../../../../supabase/functions/_shared/work-action-prefill';

export type PrefillContext={organizationId:string;staffId:string;day:string;action:'manual'|'leave';previousId:string|null};

export function WorkActionPaste({context,locked,canApply,apply}:{context:PrefillContext;locked:boolean;
 canApply:(c:WorkActionPrefill)=>boolean;apply:(c:WorkActionPrefill)=>void}){
 const [text,setText]=useState('');
 const [candidate,setCandidate]=useState<WorkActionPrefill|null>(null);
 const [message,setMessage]=useState('');
 function matches(c:WorkActionPrefill){
   return c.organization_id===context.organizationId.toLowerCase()&&c.staff_id===context.staffId.toLowerCase()&&
    c.day===context.day&&c.action===context.action&&c.previous_id===(context.previousId?.toLowerCase()??null);
 }
 async function paste(){
   if(locked||text.trim())return;
   try{
     const value=await navigator.clipboard.readText();
     if(value.length>4096)throw Error('size');
     setText(current=>current.trim()?current:value);setCandidate(null);setMessage('入力欄の内容を確認し、候補を確認してください。');
   }catch{setMessage('入力欄をタップし、端末の貼り付け操作を使ってください。');}
 }
 function inspect(){
   setCandidate(null);
   try{
     if(locked||text.length>4096)throw Error('unavailable');
     const c=parseWorkActionPrefill(JSON.parse(text));
     if(!c||!matches(c)||!canApply(c))throw Error('unavailable');
     setCandidate(c);setMessage('');
   }catch{setMessage('候補の事業所・職員・対象日・申請の版・入力状態を確認してください。現在の入力は保持しています。');}
 }
 function confirm(){
   if(!candidate||locked||!matches(candidate)||!canApply(candidate)){setMessage('候補を反映できません。現在の対象・入力を確認してください。');return;}
   apply(candidate);setText('');setCandidate(null);setMessage('入力に反映しました。まだ申請されていません。既存フォームで内容を確認して申請してください。');
 }
 return <Stack spacing={1}>
   <Typography component="h3" variant="subtitle2">AI入力候補の確認</Typography>
   <AppTextField multiline minRows={2} label="勤務・休暇の入力候補JSON" value={text} disabled={locked}
      onChange={e=>{setText(e.target.value);setCandidate(null);setMessage('');}}/>
   {!text.trim()&&<AppButton variant="text" disabled={locked} onClick={()=>void paste()}>コピーした候補を貼り付け</AppButton>}
   <AppButton variant="outlined" disabled={locked||!text.trim()} onClick={inspect}>候補を確認</AppButton>
   {candidate&&<Stack spacing={0.5}>
     <Typography>{candidate.day}　{candidate.action==='manual'?
       {'work':'勤務補完','break':'休憩','subtract':'勤務の短縮'}[candidate.work_kind]:
       {'day':'1日休暇','am':'午前休暇','pm':'午後休暇','hour':'時間休暇'}[candidate.unit]}</Typography>
     {candidate.start!==null&&candidate.end!==null&&<Typography>{formatSeconds(candidate.start)}〜{formatSeconds(candidate.end)}</Typography>}
     {candidate.action==='leave'&&!candidate.leave_id&&<Typography>利用する休暇は既存フォームで選択してください。</Typography>}
     {candidate.reason&&<Typography>{candidate.reason}</Typography>}
     <AppButton disabled={locked} onClick={confirm}>この候補を入力に反映する</AppButton>
   </Stack>}
   {message&&<Typography role="status">{message}</Typography>}
 </Stack>;
}
function formatSeconds(sec:number){return [Math.floor(sec/3600),Math.floor(sec/60)%60,sec%60].map(n=>String(n).padStart(2,'0')).join(':');}
