'use client';
import { useRef, useState } from 'react';
import { Typography } from '@/components/ui/mui';
import { AppButton } from '@/components/ui';
import type { ReceiptCoordinate } from './receiptCoordinate';

export function ReceiptCoordinateView({receipt}:{receipt:ReceiptCoordinate}){
 const text=JSON.stringify(receipt);const node=useRef<HTMLPreElement>(null);const [status,setStatus]=useState<{text:string;message:string}|null>(null);
 async function copy(){
   try{await navigator.clipboard.writeText(text);setStatus({text,message:'受付情報をコピーしました。AIの会話に貼り付けてください。'});}
   catch{const pre=node.current;if(pre){const details=pre.closest('details');if(details)details.open=true;const range=document.createRange();range.selectNodeContents(pre);const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(range);}setStatus({text,message:'受付情報を選択しました。端末のコピー操作を使ってください。'});}
 }
 return <details><summary>AIでこの受付結果を確認する</summary>
  <Typography variant="body2">正式な受付の照会には別途外部照会許可が必要です。本人照会では勤務日時点の本人関係も確認されます。照会できなくても正規Webの保存結果を否定するものではありません。結果不明時は再送しないでください。</Typography>
  <AppButton variant="outlined" onClick={()=>void copy()}>受付情報をコピー</AppButton>
  {status?.text===text&&<Typography variant="body2" role="status">{status.message}</Typography>}
  <details><summary>受付情報の詳細</summary>
    <Typography ref={node} component="pre" variant="body2" sx={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',userSelect:'text'}}>{text}</Typography>
  </details>
 </details>;
}
