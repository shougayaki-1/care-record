'use client';

import { useCallback, useState, type ReactNode } from 'react';
import EventAvailableIcon from '@mui/icons-material/EventAvailable';
import {
  AppButton, AppTextField, DateTimeField, FormPageSkeleton, InnerPageHeader, NumberField, PageBody, PageLayout,
  SectionCard, SelectField,
} from '@/components/ui';
import { Alert, Stack, Typography } from '@/components/ui/mui';
import { readWorkSettings } from '@/app/actions/attendanceWork';
import { useWorkspace } from '@/context/WorkspaceContext';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import type { SettingCommand, WorkSettings } from '@/features/attendance/work/contract';
import { duration, dateShift, timestamp, weekLabels } from '@/features/attendance/work/format';
import { WorkNotice, useWorkOperations } from '@/features/attendance/work/WorkOperations';

import { LimitSettings } from './LimitSettings';

type Save = (command: SettingCommand) => Promise<boolean>;
const days = weekLabels.map((d,i) => ({value:String(i),label:d+'曜日'}));
const holidayOptions = [...days, {value:'-1',label:'日付ごとに設定'}];
const booleanOptions = [{value:'true',label:'法定休日'},{value:'false',label:'法定休日以外'}];
const noOp = () => {};
const row = {xs:'column',md:'row'} as const;

function Heading({children}:{children:ReactNode}) {
  return <Typography variant="h6" component="h2" gutterBottom>{children}</Typography>;
}

function Rules({settings,save,busy}:{settings:WorkSettings;save:Save;busy:boolean}) {
  const [effectiveFrom, setEffective] = useState('');
  const [week, setWeek] = useState('');
  const [hours, setHours] = useState('');
  const [premium, setPremium] = useState('');
  const [holiday, setHoliday] = useState('');
  const submit = async () => {
    if (hours !== '40' && hours !== '44') return;
    await save({kind:'rule',regime:'ordinary',effectiveFrom,weekStart:Number(week),
      weeklyHours:hours==='40' ? 40 : 44,premiumStart:Number(premium),holiday:Number(holiday)});
  };
  const complete = effectiveFrom && week && hours && holiday && Number(premium)>=1 && Number(premium)<=28;
  return <SectionCard>
    <Heading>通常勤務の規則</Heading>
    <Stack spacing={2}>
      <Typography variant="body2">1日8時間、深夜22時〜翌5時の通常勤務が対象です。実際に適用する規則を確認して登録してください。同じ開始日の再登録は新しい版として残ります。</Typography>
      {!settings.rules.length && <Alert severity="info">勤務規則は未設定です。設定前でも提供記録と内勤の承認、勤務実績の確認は利用できます。</Alert>}
      <Stack direction={row} spacing={2}>
        <DateTimeField required kind="date" label="適用開始日" value={effectiveFrom} onChange={e => setEffective(e.target.value)} />
        <SelectField required label="週の起算日" value={week} onChange={setWeek} options={days}/>
        <SelectField required label="週の上限" value={hours} onChange={setHours}
          options={[{value:'40',label:'40時間'},{value:'44',label:'44時間（特例適用時）'}]}/>
      </Stack>
      <Stack direction={row} spacing={2}>
        <NumberField required label="割増月の起算日" helperText="1〜28日" value={premium}
          onChange={e => setPremium(e.target.value)} slotProps={{htmlInput:{min:1,max:28,step:1}}}/>
        <SelectField required label="法定休日" value={holiday} onChange={setHoliday} options={holidayOptions}/>
      </Stack>
      <AppButton disabled={busy || !complete} onClick={() => void submit()}>勤務規則を保存</AppButton>
      {settings.rules.map((r,i) => <Stack key={r.at}>
        <Typography fontWeight="bold">{r.effectiveFrom}から　{weekLabels[r.weekStart]}曜起算・週{r.weeklyHours}時間</Typography>
        <Typography variant="body2">割増月は{r.premiumStart}日起算　法定休日は{r.holiday<0 ? '日付ごとに設定' : weekLabels[r.holiday]+'曜日'}</Typography>
        <Typography variant="caption" color="text.secondary">{settings.rules[i-1]?.effectiveFrom === r.effectiveFrom ? '旧版　' : ''}{timestamp(r.at)} 登録</Typography>
      </Stack>)}
    </Stack>
  </SectionCard>;
}

function Holidays({settings,save,busy}:{settings:WorkSettings;save:Save;busy:boolean}) {
  const [date,setDate] = useState('');
  const [choice,setChoice] = useState('');
  const [reason,setReason] = useState('');
  return <SectionCard>
    <Heading>日付別の休日指定</Heading>
    <Stack spacing={2}>
      <Typography variant="body2">勤務規則に対して、指定した日のみ法定休日の扱いを変更します。後日の代休では元の休日区分は変わりません。</Typography>
      <Stack direction={row} spacing={2}>
        <DateTimeField required kind="date" label="休日指定日" value={date} onChange={e => setDate(e.target.value)}/>
        <SelectField required label="休日区分" options={booleanOptions} value={choice} onChange={setChoice}/>
      </Stack>
      <AppTextField required label="指定理由" value={reason} onChange={e => setReason(e.target.value)} slotProps={{htmlInput:{maxLength:500}}}/>
      <AppButton variant="outlined" disabled={busy || !date || !choice || !reason.trim()}
        onClick={() => void save({kind:'holiday', effectiveFrom:date, statutory:choice==='true', reason})}>休日指定を保存</AppButton>
      {settings.holidays.map(h => <Typography key={h.at} variant="body2" sx={{overflowWrap:'anywhere'}}>
        {h.workDate}　{h.statutory ? '法定休日' : '法定休日以外'}　{h.reason}（{timestamp(h.at)} 登録）
      </Typography>)}
    </Stack>
  </SectionCard>;
}

function LeaveSettings({settings,save,busy}:{settings:WorkSettings;save:Save;busy:boolean}) {
  const [staff,setStaff] = useState('');
  const [type,setType] = useState('');
  const [name,setName] = useState('');
  const [paid,setPaid] = useState('');
  const [start,setStart] = useState('');
  const [last,setLast] = useState('');
  const [minutes,setMinutes] = useState('');
  const [day,setDay] = useState('');
  const [boundary,setBoundary] = useState('');
  const [hourly,setHourly] = useState('');
  const complete = staff && type && start && last && start<=last && Number(minutes)>0
    && Number(day)>0 && (type==='statutory' || name.trim() && paid);
  const submit = () => save({kind:'grant',staffId:staff,effectiveFrom:start,until:dateShift(last,1),
    type:type==='statutory'?'statutory':'custom',label:type==='statutory'?'年次有給休暇':name.trim(),
    paid:type==='statutory' || paid==='true', dayMinutes:Number(day), minutes:Number(minutes),
    ...(boundary ? {halfBoundary:Number(boundary.slice(0,2))*60+Number(boundary.slice(3,5))}:{}),
    ...(hourly ? {hourly:Number(hourly)}:{}),
  });
  return <SectionCard>
    <Heading>休暇の付与</Heading>
    {!settings.staff.length ? <Alert severity="info">職員名簿に対象の職員を登録してください。</Alert> : <Stack spacing={2}>
      <Typography variant="body2">付与根拠と残数を確認し、新しく使用できる分のみ登録してください。休暇は本人の勤務画面から申請できます。</Typography>
      <Stack direction={row} spacing={2}>
        <SelectField required label="付与する職員" options={settings.staff.map(s=>({value:s.id,label:s.name+'（'+s.id.slice(0,8)+'）'}))}
          value={staff} onChange={setStaff}/>
        <SelectField required label="休暇の種類" options={[{value:'statutory',label:'年次有給休暇'},{value:'custom',label:'事業所独自の休暇'}]}
          value={type} onChange={setType}/>
      </Stack>
      {type==='custom' && <Stack direction={row} spacing={2}>
        <AppTextField required label="名称" value={name} onChange={e => setName(e.target.value)} slotProps={{htmlInput:{maxLength:48}}}/>
        <SelectField required label="賃金の扱い" options={[{value:'true',label:'有給'},{value:'false',label:'無給'}]} value={paid} onChange={setPaid}/>
      </Stack>}
      <Stack direction={row} spacing={2}>
        <DateTimeField required kind="date" label="付与開始日" value={start} onChange={e => setStart(e.target.value)}/>
        <DateTimeField required kind="date" label="使用期限（当日を含む）" value={last} onChange={e => setLast(e.target.value)}/>
      </Stack>
      <Stack direction={row} spacing={2}>
        <NumberField required label="残数（分）" value={minutes} onChange={e => setMinutes(e.target.value)}/>
        <NumberField required label="1日分の換算（分）" value={day} onChange={e => setDay(e.target.value)} helperText="2〜1,440の偶数"/>
      </Stack>
      <Stack direction={row} spacing={2}>
        <DateTimeField kind="time" label="半休の境界時刻" value={boundary} onChange={e => setBoundary(e.target.value)} helperText="半休がある場合のみ"/>
        <NumberField label="時間休に使える残数（分）" value={hourly} onChange={e => setHourly(e.target.value)} helperText="時間休がある場合のみ"/>
      </Stack>
      <AppButton variant="outlined" disabled={!complete || busy} onClick={() => void submit()}>休暇を付与</AppButton>
      {settings.grants.map(g => <Typography key={g.at} variant="body2">
        {g.name}　{g.label}（{g.paid?'有給':'無給'}）{duration(g.minutes*60)}　{g.startsOn}〜{dateShift(g.until,-1)}
      </Typography>)}
    </Stack>}
  </SectionCard>;
}

function Settings({org}:{org:string}) {
  const operations = useWorkOperations(org);
  const load = useCallback(() => readActionResult(readWorkSettings(org)), [org]);
  const {data, loading, error, refresh} = useRecordQuery({organizationId:org,queryKey:'work-settings',load,empty:null,onError:noOp});
  if (error) return <Alert severity="error" action={needsActionRecovery(error) ? <RecoveryLogoutButton/> :
    <AppButton variant="text" onClick={() => void refresh()}>再試行</AppButton>}>{getActionErrorMessage(error)}</Alert>;
  if (!data) return <FormPageSkeleton/>;
  const save: Save = command => operations.run([{label:'勤務設定',
    mutation:{operation:'settings',pin:data.pin,request:crypto.randomUUID(),command}}]);
  const props = {settings:data,save,busy:loading || operations.disabled};
  return <Stack spacing={2}>
    <WorkNotice operations={operations}/>
    <Rules {...props}/>
    <Holidays {...props}/>
    <LeaveSettings {...props}/>
    <LimitSettings {...props}/>
  </Stack>;
}

export default function WorkSettingsPage() {
  const {currentOrg,loading} = useWorkspace();
  if (loading || !currentOrg) return <FormPageSkeleton/>;
  return <PageLayout>
    <InnerPageHeader icon={<EventAvailableIcon/>} title="勤務規則・休日"/>
    <PageBody maxWidth={840}><Settings org={currentOrg.id} key={currentOrg.id}/></PageBody>
  </PageLayout>;
}
