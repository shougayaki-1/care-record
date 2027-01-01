'use client';

import { useState } from 'react';
import { AppButton, AppTextField } from '@/components/ui';
import { Stack, Typography } from '@/components/ui/mui';
import type { WorkDay, WorkStaff } from '@/features/attendance/work/contract';
import { duration } from '@/features/attendance/work/format';
import type { WorkOperations } from '@/features/attendance/work/WorkOperations';

type Source = WorkDay['sources'][number];

const labels = {
  unlinked:'照合する請求根拠がある場合のみ入力',
  pending:'請求または事業所負担の確認が必要です',
  conflict:'請求と事業所負担の合計が提供時間を超えています',
  matched:'提供時間と一致しています',
  excluded:'請求対象外の事業所負担を確認済みです',
  stale:'原本が変わりました。承認済みの請求根拠を再確認してください',
};
function minutes(s?:number|null) {
  return s == null ? '' : String(Math.floor(s/60))+(s%60 ? ':'+String(s%60).padStart(2,'0') : '');
}
function quantity(text:string) {
  const match = /^(\d{1,4})(?::([0-5]\d))?$/.exec(text.trim());
  return match ? Number(match[1])*60 + Number(match[2] || 0) : NaN;
}

export function ClaimReview({source,day,staff,operations,enabled}:{
  source:Source;day:WorkDay;staff:WorkStaff;operations:WorkOperations;enabled:boolean;
}) {
  const claim = source.claim;
  const stale = claim?.state==='stale';
  const [billed,setBilled] = useState(stale ? '' : minutes(claim?.billed));
  const [burden,setBurden] = useState(stale ? '' : minutes(claim?.burden));
  const [reason,setReason] = useState(stale ? '' : claim?.reason ?? '');
  const bill = quantity(billed);
  const expense = quantity(burden || '0');
  const valid = bill<=86400 && expense<=86400 && (expense===0 || reason.trim());
  if (!claim || !source.recordId || !day.pin) return null;
  const report = source.recordId;
  const pin = day.pin;
  return <details open={stale || claim.state==='pending' || claim.state==='conflict'}>
    <summary>提供と請求の照合　{labels[claim.state]}</summary>
    <Stack spacing="0.75rem">
      {!stale && claim.billed != null && <Typography variant="body2" sx={{overflowWrap:'anywhere'}}>
        承認済み請求 {duration(claim.billed)}　事業所負担 {duration(claim.burden)}　{claim.reason}
      </Typography>}
      {enabled && <>
        <Typography variant="body2">提供記録全体の承認済みの根拠を記録します。事業所負担は実働に含まれます。請求や外部送信は行いません。</Typography>
        <AppTextField required label="承認済み請求時間" helperText="分で入力。秒を含む場合は「分:秒」"
          slotProps={{inputLabel:{shrink:true}}}
          value={billed} onChange={e=>setBilled(e.target.value)}/>
        <AppTextField label="確認済み事業所負担" helperText="分で入力" slotProps={{inputLabel:{shrink:true}}}
          value={burden} onChange={e=>setBurden(e.target.value)}/>
        {expense>0 && <AppTextField required label="事業所負担の理由" value={reason}
          onChange={e=>setReason(e.target.value)} helperText="個人名や利用者情報は入力しないでください"
          slotProps={{inputLabel:{shrink:true},htmlInput:{maxLength:240}}}/>}
        <AppButton variant="outlined" disabled={operations.disabled || !valid}
          onClick={()=>void operations.run([{label:staff.name+'　請求照合',
            mutation:{operation:'claim',staff:staff.id,date:day.workDate,pin,report,request:crypto.randomUUID(),
              billed:bill,burden:expense,reason:expense ? reason.trim() : ''}}])}>照合した根拠を保存</AppButton>
      </>}
    </Stack>
  </details>;
}
