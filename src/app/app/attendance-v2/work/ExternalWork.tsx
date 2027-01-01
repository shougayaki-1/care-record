'use client';

import { useState } from 'react';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { AppButton, AppTextField, DateTimeField, SelectField, SwitchField } from '@/components/ui';
import type { EventCommand, ExternalInterval, WorkEvent } from '@/features/attendance/work/contract';
import { clock, clockSeconds } from '@/features/attendance/work/format';

const orderLabels = {earlier:'自事業所より前',later:'自事業所より後',unknown:'未確認'};
const statusLabels = {scheduled:'所定内',unscheduled:'所定外',unknown:'未確認'};
const options = (labels: Record<string,string>) => Object.entries(labels).map(([value,label])=>({value,label}));
const fieldPair = {direction:'row',useFlexGap:true,flexWrap:'wrap',spacing:'0.75rem',sx:{'& > *':{flex:'1 1 12rem'}}} as const;
const selectSlots = {inputLabel:{shrink:true}};

export function ExternalEvidence({items}:{items:ExternalInterval[]}) {
  if (!items.length) return <Typography variant="body2">他社勤務なし</Typography>;
  return <Stack spacing={1}>{items.map((x,i)=><Typography key={i} variant="body2">
    {clock(x.startSecond)}〜{clock(x.endSecond)}　契約は{orderLabels[x.contractOrder]}　{statusLabels[x.scheduledStatus]}
  </Typography>)}</Stack>;
}

type Line = {start:string;end:string;order:string;status:string};
const emptyLine:Line = {start:'',end:'',order:'',status:''};

function asInterval(line:Line):ExternalInterval|null {
  const startSecond = clockSeconds(line.start);
  const endSecond = clockSeconds(line.end);
  const {order,status} = line;
  if (!(startSecond<endSecond) || (order!=='earlier' && order!=='later' && order!=='unknown') ||
     (status!=='scheduled' && status!=='unscheduled' && status!=='unknown')) return null;
  return {startSecond,endSecond,contractOrder:order,scheduledStatus:status};
}

export function ExternalForm({save,disabled,previous}:{
  save:(command:EventCommand)=>Promise<boolean>; disabled:boolean; previous?:WorkEvent;
}) {
  const [mode,setMode] = useState(previous ? previous.external?.length ? 'work' : 'none' : '');
  const [rows,setRows] = useState<Line[]>(() => previous?.external?.length ? previous.external.map(r=>({
    start:clock(r.startSecond),end:clock(r.endSecond),order:r.contractOrder,status:r.scheduledStatus,
  })):[emptyLine]);
  const [reason,setReason] = useState('');
  const intervals = mode==='work' ? rows.map(asInterval).filter((v):v is ExternalInterval=>v!==null) : [];
  const complete = mode && (mode==='none' || intervals.length===rows.length) && (!previous||reason.trim());
  function change(index:number,next:Partial<Line>) {
    setRows(rows.map((row,i)=>i===index?{...row,...next}:row));
  }
  return <Stack spacing="0.75rem">
    <Alert severity="info">他社の名称や給与額は入力しません。確認した時間は自事業所の実働に加算されません。</Alert>
    <SelectField label="この日の他社勤務" required slotProps={selectSlots} options={[{value:'none',label:'なし'},{value:'work',label:'あり'}]}
      value={mode} onChange={setMode}/>
    {mode==='work' && <>
      {rows.map((r,i)=><Stack key={i} spacing="0.75rem">
        <Typography variant="subtitle2">勤務区間 {i+1}</Typography>
        <Stack {...fieldPair}>
          <DateTimeField required kind="time" label="他社での開始" slotProps={{htmlInput:{step:1}}} value={r.start}
            onChange={e=>change(i,{start:e.target.value})}/>
          <DateTimeField required kind="time" label="他社での終了" slotProps={{htmlInput:{step:1}}}
            disabled={r.end==='24:00'} value={r.end==='24:00'?'00:00':r.end} onChange={e=>change(i,{end:e.target.value})}/>
        </Stack>
        <SwitchField label="終了は翌日0時" checked={r.end==='24:00'} onChange={e=>change(i,{end:e.target.checked?'24:00':''})}/>
        <Stack {...fieldPair}>
          <SelectField required label="契約を結んだ順序" slotProps={selectSlots}
            value={r.order} options={options(orderLabels)} onChange={order=>change(i,{order})}/>
          <SelectField required label="所定時間の内外" slotProps={selectSlots}
            value={r.status} options={options(statusLabels)} onChange={status=>change(i,{status})}/>
        </Stack>
        {rows.length>1 && <AppButton variant="text" onClick={()=>setRows(rows.filter((_,j)=>j!==i))}>この区間を外す</AppButton>}
      </Stack>)}
      <AppButton variant="text" disabled={rows.length>=32} onClick={()=>setRows([...rows,emptyLine])}>他社勤務の区間を追加</AppButton>
    </>}
    {previous && <AppTextField label="訂正理由" required value={reason} slotProps={{htmlInput:{maxLength:500}}}
      onChange={e=>setReason(e.target.value)}/>}
    <AppButton variant="outlined" disabled={disabled||!complete} onClick={()=>void save({
      verb:previous?'resubmit':'submit',eventId:previous?.id,kind:'external',intervals,reason,
    })}>{previous?'他社勤務を再申告':'他社勤務を申告'}</AppButton>
  </Stack>;
}
