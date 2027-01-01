'use client';

import { useState } from 'react';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { AppButton, DateTimeField, NumberField, SectionCard, SelectField, SwitchField } from '@/components/ui';
import type { WorkSettings, SettingCommand } from '@/features/attendance/work/contract';
import { dateShift, duration, timestamp } from '@/features/attendance/work/format';

type Limit = WorkSettings['limits'][number];
const row = {xs:'column',md:'row'} as const;
const numeric = (n:string, min:number, max:number) => !n || /^\d+$/.test(n) && Number(n)>=min && Number(n)<=max;
const value = (n:number|null, unit=1) => n===null ? '' : String(n/unit);

function Summary({entry,old}:{entry:Limit;old:boolean}) {
  const {target,cap,rest,run,off,general} = entry;
  return <Stack>
    <Typography variant="body2" fontWeight="bold">{entry.name}（{entry.staffId.slice(-8)}）　{entry.startsOn}〜{dateShift(entry.until,-1)}</Typography>
    <Typography variant="body2">
      {target!==null && '目標 '+duration(target)+'　'}
      {cap!==null && '時間外上限 '+duration(cap)+'　'}
      {rest!==null && '最短休息 '+duration(rest)+'　'}
      {run!==null && '最長連続勤務 '+run+'日　'}
      {off!==null && '最低休日 '+off+'日　'}
      {general && '時間外・休日の合算を確認　'}
      {entry.holdExcess && '上限超過を増やすシフトは保留'}
    </Typography>
    <Typography variant="caption" color="text.secondary">{old && '旧版　'}{timestamp(entry.at)} 登録</Typography>
  </Stack>;
}

export function LimitSettings({settings,save,busy,fixedStaff}:{
  settings:WorkSettings;save:(command:SettingCommand)=>Promise<boolean>;busy:boolean;fixedStaff?:string;
}) {
  const [staffId,setStaff] = useState(fixedStaff ?? '');
  const [start,setStart] = useState('');
  const [last,setLast] = useState('');
  const [target,setTarget] = useState('');
  const [cap,setCap] = useState('');
  const [rest,setRest] = useState('');
  const [run,setRun] = useState('');
  const [off,setOff] = useState('');
  const [general,setGeneral] = useState(false);
  const [holdExcess,setHoldExcess] = useState(false);
  const canHold = cap!=='' || general;
  const validRange = start && last && start<=last && Date.parse(last)-Date.parse(start)<31*86_400_000;
  const validCounts = numeric(target,1,44640) && numeric(cap,0,44640) && numeric(rest,0,44640)
    && numeric(run,1,31) && numeric(off,0,31);
  const complete = validRange && staffId && validCounts && (!holdExcess || canHold) && (target || cap || rest || run || off || general);
  const submit = () => save({kind:'limit',staffId,effectiveFrom:start,until:dateShift(last,1),general,holdExcess,
    ...(target && {target:Number(target)*60}), ...(cap && {cap:Number(cap)*60}), ...(rest && {rest:Number(rest)*60}),
    ...(run && {run:Number(run)}), ...(off && {off:Number(off)}),
  });
  function load(entry:Limit) {
    setStaff(entry.staffId);
    setStart(entry.startsOn); setLast(dateShift(entry.until,-1));
    setTarget(value(entry.target,60)); setCap(value(entry.cap,60)); setRest(value(entry.rest,60));
    setRun(value(entry.run)); setOff(value(entry.off)); setGeneral(entry.general); setHoldExcess(entry.holdExcess===true);
  }
  return <SectionCard>
    <details>
      <summary>勤務上限・勤務間の休息（任意）</summary>
      <Stack spacing={2} mt={2}>
        <Typography variant="body2">確認したい項目だけを登録すると、職員本人と勤怠管理者の勤務画面に実績・予定と注意点が表示されます。給与の計算には影響しません。</Typography>
        {!fixedStaff && <SelectField required label="上限を設定する職員" value={staffId} onChange={setStaff}
          options={settings.staff.map(s=>({value:s.id,label:s.name+'（'+s.id.slice(-8)+'）'}))}/>}
        <Stack direction={row} spacing={2}>
          <DateTimeField required kind="date" label="確認の開始日" value={start} onChange={e=>setStart(e.target.value)}/>
          <DateTimeField required kind="date" label="確認の終了日（当日を含む）" value={last} onChange={e=>setLast(e.target.value)}/>
        </Stack>
        <Typography variant="caption" color={start && last && !validRange ? 'error':'text.secondary'}>
          期間は1〜31日です。職員と期間が同じ場合は新しい版として保存します。
        </Typography>
        <Stack direction={row} spacing={2}>
          <NumberField label="実働の目標（分）" value={target} onChange={e=>setTarget(e.target.value)}/>
          <NumberField label="時間外の上限（分）" value={cap} onChange={e=>setCap(e.target.value)}/>
          <NumberField label="最短の休息（分）" value={rest} onChange={e=>setRest(e.target.value)}/>
        </Stack>
        <Stack direction={row} spacing={2}>
          <NumberField label="連続勤務の上限（日）" value={run} onChange={e=>setRun(e.target.value)}/>
          <NumberField label="休日の最低日数（日）" value={off} onChange={e=>setOff(e.target.value)}/>
        </Stack>
        {!validCounts && <Alert severity="warning">整数で入力してください。実働目標と連続勤務は1以上、他は0以上で、いずれも31日分までです。</Alert>}
        <SwitchField label="時間外・休日勤務の合算を確認する" checked={general} onChange={e=>setGeneral(e.target.checked)}/>
        {general && <Typography variant="body2">以前の集計がない場合は、過去数か月の平均を未確認として表示します。</Typography>}
        {(canHold || holdExcess) && <Stack>
          <SwitchField label="上限超過を増やすシフトの確定を保留する" checked={holdExcess} onChange={(_,checked)=>setHoldExcess(checked)}/>
          {holdExcess && !canHold
            ? <Alert severity="warning">時間外の上限か、時間外・休日勤務の合算を設定してください。</Alert>
            : <Typography variant="caption">実働の目標は注意の表示だけです。勤務実績の登録、超過を減らす短縮や取消は引き続きできます。</Typography>}
        </Stack>}
        <AppButton variant="outlined" disabled={busy||!complete} onClick={()=>void submit()}>勤務上限を保存</AppButton>
        {settings.limits.map((l,i)=>{
          const old = settings.limits.slice(0,i).some(r=>r.staffId===l.staffId && r.startsOn===l.startsOn && r.until===l.until);
          return <Stack key={l.at} direction={row} spacing={1}>
            <Summary entry={l} old={old}/>
            {!old && <AppButton variant="text" onClick={()=>load(l)}>この設定を呼び出す</AppButton>}
          </Stack>;
        })}
      </Stack>
    </details>
  </SectionCard>;
}
