'use client';
import { useRef, useState } from 'react';
import { AppButton } from '@/components/ui/AppButton';
import { Stack, TextField, Typography } from '@/components/ui/mui';

export type PrefillReceipt={record_id:string;revision_id:string;current_version:number;requested_status:'draft'|'pending'|'approved'|'remanded';replayed:boolean};
export function RecordMcpReceipt({receipt}:{receipt:PrefillReceipt}){
  const value=JSON.stringify(receipt,null,2);
  const field=useRef<HTMLTextAreaElement>(null);
  const [notice,setNotice]=useState('');
  const status={draft:'下書き保存',pending:'承認待ちの保存・提出',approved:'承認済みへの保存',remanded:'差戻し状態での保存'}[receipt.requested_status];
  async function copy(){
    try{await navigator.clipboard.writeText(value);setNotice('保存結果をコピーしました。AIとの会話に貼り付けて、現在の記録を照会できます。');}
    catch{field.current?.closest('details')?.setAttribute('open','');field.current?.focus();field.current?.select();setNotice('選択した保存結果をコピーしてください。');}
  }
  return <Stack spacing={1}>
    <Typography color="text.primary">保存要求「{status}」の受付結果です。現在の状態は記録IDで確認できます。</Typography>
    <Typography variant="body2">版: {receipt.current_version}</Typography>
    <AppButton variant="outlined" onClick={()=>void copy()}>保存結果をコピー</AppButton>
    {notice&&<Typography role="status" variant="body2">{notice}</Typography>}
    <details><summary>記録ID・版・保存結果JSON</summary><Typography variant="body2">記録ID: {receipt.record_id}</Typography><TextField fullWidth inputRef={field} label="AIへの保存結果" multiline minRows={3} maxRows={7} value={value} slotProps={{input:{readOnly:true}}}/></details>
  </Stack>;
}
