'use client';

import { useCallback, useState, useEffect, type ReactNode } from 'react';
import {
  AppButton, AppTextField, DateTimeField, FormPageSkeleton, NumberField,
  SectionCard, SelectField,
} from '@/components/ui';
import { Alert, Box, Stack, Typography } from '@/components/ui/mui';
import { readWorkSettings } from '@/app/actions/attendanceWork';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import type { SettingCommand, WorkSettings } from '@/features/attendance/work/contract';
import { duration, dateShift, holidayLabels, timestamp, todayJst, weekLabels } from '@/features/attendance/work/format';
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

function Rules({settings,save,busy,ruleDate,targetStaff,onOpenIndividual}:{
  settings:WorkSettings;save:Save;busy:boolean;ruleDate?:string;targetStaff?:string;onOpenIndividual?:()=>void;
}) {
  const [effectiveFrom, setEffective] = useState('');
  const [week, setWeek] = useState('');
  const [hours, setHours] = useState('');
  const [premium, setPremium] = useState('');
  const [holiday, setHoliday] = useState('');
  const [editing, setEditing] = useState(false);
  const targetDate = ruleDate ?? todayJst();
  const applicable = settings.rules.filter(r => r.effectiveFrom <= targetDate).sort((a,b) =>
    b.effectiveFrom.localeCompare(a.effectiveFrom) || Date.parse(b.at)-Date.parse(a.at))[0];
  const showEditor = !applicable || editing;
  const scopedStaff = targetStaff && settings.staff.find(row => row.id === targetStaff);
  const missingHoliday = ruleDate && scopedStaff && applicable?.holiday === -1
    && !settings.holidays.some(row => row.workDate === targetDate && (!row.staffId || row.staffId === scopedStaff.id));
  function toggleEditing() {
    // Explicit editing starts from the applicable saved rule. A new date
    // still must be confirmed rather than copying or guessing one.
    if (!editing && applicable && !effectiveFrom && !week && !hours && !premium && !holiday) {
      setWeek(String(applicable.weekStart));
      setHours(String(applicable.weeklyHours));
      setPremium(String(applicable.premiumStart));
      setHoliday(String(applicable.holiday));
    }
    setEditing(value => !value);
  }
  const submit = async () => {
    if (hours !== '40' && hours !== '44') return;
    await save({kind:'rule',regime:'ordinary',effectiveFrom,weekStart:Number(week),
      weeklyHours:hours==='40' ? 40 : 44,premiumStart:Number(premium),holiday:Number(holiday)});
  };
  const complete = effectiveFrom && week && hours && holiday && Number(premium)>=1 && Number(premium)<=28;
  return <SectionCard>
    <Heading>通常勤務の規則</Heading>
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">確認対象日　{targetDate}</Typography>
      {applicable ? <Stack spacing={1}>
        <Typography>適用中の版　{applicable.effectiveFrom}から</Typography>
        <Typography variant="body2">{weekLabels[applicable.weekStart]}曜起算・週{applicable.weeklyHours}時間　割増月は{applicable.premiumStart}日起算</Typography>
        <Typography variant="body2">法定休日：{applicable.holiday < 0 ? '日付ごとに設定' : weekLabels[applicable.holiday]+'曜日'}</Typography>
        <Typography color="text.secondary" variant="body2">該当日の規則を表示しています。個別の休日指定や実績は勤務詳細で確認してください。</Typography>
        {missingHoliday && <Stack spacing={1} alignItems="flex-start">
          <Typography variant="body2">{targetDate}・{scopedStaff.name}の法定休日区分は未指定です。</Typography>
          {onOpenIndividual && <AppButton variant="text" onClick={onOpenIndividual}>対象日の休日を指定</AppButton>}
        </Stack>}
        <Box><AppButton variant="outlined" onClick={toggleEditing}>{editing ? '規則の入力欄を閉じる' : '勤務規則を改定・訂正'}</AppButton></Box>
      </Stack> : <Alert severity="warning">対象日に適用する勤務規則が未設定です。実際の規則を登録してください。設定前でも提供記録・内勤の承認と勤務実績の確認はできます。</Alert>}
      <Box hidden={!showEditor} sx={{'&[hidden]':{display:'none'}}}>
      <Stack spacing={2}>
      <Typography variant="body2">1日8時間、深夜22時〜翌5時の通常勤務が対象です。同じ適用開始日で保存すると新しい版として残ります。</Typography>
      <Stack direction={row} spacing={2}>
        <DateTimeField required kind="date" label="適用開始日" value={effectiveFrom} onChange={e => setEffective(e.target.value)} />
        <SelectField required label="週の起算日" value={week} onChange={setWeek} options={days}/>
        <SelectField required label="週の上限" value={hours} onChange={setHours}
          options={[{value:'40',label:'40時間'},{value:'44',label:'44時間（特例適用時）'}]}/>
      </Stack>
      <Stack direction={row} spacing={2}>
        <NumberField required label="割増月の起算日" helperText="1〜28日。給与の締日とは別です。" value={premium}
          onChange={e => setPremium(e.target.value)} slotProps={{htmlInput:{min:1,max:28,step:1}}}/>
        <SelectField required label="法定休日" value={holiday} onChange={setHoliday} options={holidayOptions}/>
      </Stack>
      <AppButton disabled={busy || !complete} onClick={() => void submit()}>勤務規則を保存</AppButton>
      </Stack>
      </Box>
      {!!settings.rules.length && <Box component="details">
        <Box component="summary" sx={{minHeight:44,py:1,cursor:'pointer'}}>勤務規則の登録履歴（{settings.rules.length}件）</Box>
        <Stack spacing={1.5}>
      {settings.rules.map((r,i) => <Stack key={r.effectiveFrom+'/'+r.at+'/'+i}>
        <Typography fontWeight="bold">{r.effectiveFrom}から　{weekLabels[r.weekStart]}曜起算・週{r.weeklyHours}時間</Typography>
        <Typography variant="body2">割増月は{r.premiumStart}日起算　法定休日は{r.holiday<0 ? '日付ごとに設定' : weekLabels[r.holiday]+'曜日'}</Typography>
        <Typography variant="caption" color="text.secondary">{settings.rules[i-1]?.effectiveFrom === r.effectiveFrom ? '旧版　' : ''}{timestamp(r.at)} 登録</Typography>
      </Stack>)}
        </Stack>
      </Box>}
    </Stack>
  </SectionCard>;
}

type HolidayDraft = { date:string; choice:string; reason:string; staff:string; action:string; replacement:string };

function Holidays({settings,save,busy,staffId,ruleDate,targetStaff,holidayRequest}:{
  settings:WorkSettings;save:Save;busy:boolean;staffId?:string;ruleDate?:string;targetStaff?:string;holidayRequest?:number;
}) {
  const initialDraft = (): HolidayDraft => ({
    date: ruleDate ?? '', choice: '', reason: '',
    staff: staffId ?? (targetStaff ? (settings.staff.some(s=>s.id===targetStaff) ? targetStaff : '') : 'all'),
    action: 'designation', replacement: '',
  });
  const [ordinary, setOrdinary] = useState(initialDraft);
  const [focused, setFocused] = useState(initialDraft);
  // Retain each kind of unsaved draft when the menu is traversed. The
  // editor is keyed to the linked person/date; an ordinary draft never
  // supplies the explicit linked designation.
  const isFocused = holidayRequest !== undefined;
  const {date, choice, reason, staff, action, replacement} = isFocused ? focused : ordinary;
  const update = (patch: Partial<HolidayDraft>) =>
    (isFocused ? setFocused : setOrdinary)(draft => ({...draft,...patch}));
  const setDate = (date:string) => update({date});
  const setChoice = (choice:string) => update({choice});
  const setReason = (reason:string) => update({reason});
  const setStaff = (staff:string) => update({staff});
  const setAction = (action:string) => update({action});
  const setReplacement = (replacement:string) => update({replacement});
  const pair = action!=='designation';
  const validStaff = staff==='all' || settings.staff.some(s=>s.id===staff);
  const complete = validStaff && date && reason.trim() && (pair ? staff!=='all' && replacement && date!==replacement : choice);
  const submit = async () => {
    const successful = action==='predesignated_substitute' || action==='retroactive_rest' || action==='restore'
      ? await save({kind:'holiday_pair',action,effectiveFrom:date,replacement,staffId:staff,reason})
      : await save({kind:'holiday',effectiveFrom:date,statutory:choice==='true',reason,...(staff!=='all' && {staffId:staff})});
    // A later edit belongs to an unsaved draft, not the completed request.
    if (successful && isFocused) setFocused(current => current === focused ? initialDraft() : current);
  };
  return <SectionCard>
    <Heading>日付別の休日指定</Heading>
    <Stack spacing={2}>
      <Typography variant="body2">職員ごとの指定を優先します。振替や代休は対象職員と両日をまとめて記録します。</Typography>
      {targetStaff && !settings.staff.some(s=>s.id===targetStaff) && <Alert severity="warning">指定した職員を確認できません。休日を指定する職員を選び直してください。</Alert>}
      <Stack direction={row} spacing={2}>
        <SelectField label="休日の扱い" disabled={isFocused} options={Object.entries(holidayLabels).map(([value,label])=>({value,label}))}
          value={action} onChange={next=>{
            setAction(next);
            if (next!=='designation' && staff==='all') setStaff('');
            else if (next==='designation' && !staff) setStaff('all');
          }}/>
        {!staffId && <SelectField label="休日を指定する職員" disabled={isFocused} required={pair} options={[
          ...(pair ? [] : [{value:'all',label:'全員'}]),
          ...settings.staff.map(s=>({value:s.id,label:s.name+'（'+s.id.slice(-8)+'）'})),
        ]} value={staff} onChange={setStaff}/>}
      </Stack>
      {action==='predesignated_substitute' && <Alert severity="info">両日の開始前に登録してください。振替先には対象職員の勤務予定が必要です。</Alert>}
      {action==='retroactive_rest' && <Alert severity="info">勤務を確認した休日の代休を記録します。元の休日の割増区分は変わりません。</Alert>}
      {action==='restore' && <Alert severity="info">登録時と同じ職員・両日を指定して、元の休日区分に戻します。</Alert>}
      <Stack direction={row} spacing={2}>
        <DateTimeField required kind="date" disabled={isFocused} label={pair?'元の法定休日':'休日指定日'} value={date} onChange={e => setDate(e.target.value)}/>
        {pair ? <DateTimeField required kind="date" label="振替先・代休日" value={replacement} onChange={e=>setReplacement(e.target.value)}/>
          : <SelectField required label="休日区分" options={booleanOptions} value={choice} onChange={setChoice}/>}
      </Stack>
      <AppTextField required label="指定理由" value={reason} onChange={e => setReason(e.target.value)} slotProps={{htmlInput:{maxLength:500}}}/>
      <AppButton variant="outlined" disabled={busy || !complete} onClick={() => void submit()}>休日指定を保存</AppButton>
      {isFocused && <AppButton intent="secondary" variant="text" disabled={busy} onClick={() => setFocused(initialDraft())}>入力を破棄</AppButton>}
      {settings.holidays.map(h => <Typography key={h.at+h.workDate} variant="body2" sx={{overflowWrap:'anywhere'}}>
        {h.staffId ? (h.name || '職員')+'（'+h.staffId.slice(-8)+'）' : '全員'}　{h.workDate}　{h.statutory ? '法定休日' : '法定休日以外'}
        {h.pairedDate && <>　{h.kind==='restore'?'振替・代休の取消':holidayLabels[h.kind]}（{h.originalSide?'対応日':'元の休日'} {h.pairedDate}）</>}
        　{h.reason}（{timestamp(h.at)} 登録）
      </Typography>)}
    </Stack>
  </SectionCard>;
}

function LeaveSettings({settings,save,busy,staffId}:{settings:WorkSettings;save:Save;busy:boolean;staffId?:string}) {
  const [staff,setStaff] = useState(staffId ?? '');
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
        {!staffId && <SelectField required label="付与する職員" options={settings.staff.map(s=>({value:s.id,label:s.name+'（'+s.id.slice(-8)+'）'}))}
          value={staff} onChange={setStaff}/>}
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

export function WorkSettingsEditor({org, staffId, section = 'all', onStaffLoaded, ruleDate, targetStaff, holidayRequest, onOpenIndividual}:{
  org:string; staffId?:string; section?:'all'|'rules'|'individual';
  onStaffLoaded?:(staff:{id:string; name:string}[] | null) => void;
  ruleDate?:string; targetStaff?:string; holidayRequest?:number;onOpenIndividual?:()=>void;
}) {
  const [seen, setSeen] = useState<typeof section[]>([section]);
  if (!seen.includes(section)) setSeen([...seen, section]);
  const showRules = section !== 'individual';
  const showIndividual = section !== 'rules';
  const operations = useWorkOperations(org);
  const load = useCallback(() => readActionResult(readWorkSettings(org)), [org]);
  const {data, loading, error, refresh} = useRecordQuery({organizationId:org,queryKey:'work-settings',load,empty:null,onError:noOp});
  useEffect(() => {
    onStaffLoaded?.(error || !data ? null : data.staff.map(({id, name}) => ({id, name})));
  }, [data, error, onStaffLoaded]);
  if (error) return <Alert severity="error" action={needsActionRecovery(error) ? <RecoveryLogoutButton/> :
    <AppButton variant="text" onClick={() => void refresh()}>再試行</AppButton>}>{getActionErrorMessage(error)}</Alert>;
  if (!data) return <FormPageSkeleton/>;
  const save: Save = command => operations.run([{label:'勤務設定',
    mutation:{operation:'settings',pin:data.pin,request:crypto.randomUUID(),command}}]);
  if (staffId && !data.staff.some(s => s.id === staffId)) {
    return <Alert severity="warning">指定した職員の勤務設定を確認できません。</Alert>;
  }
  // Grants currently have a display name but no staff ID. Show that
  // history only at office scope. A name is never a person identifier.
  const settings = staffId ? {
    ...data,
    staff: data.staff.filter(s => s.id === staffId),
    holidays: data.holidays.filter(h => h.staffId === staffId),
    limits: data.limits.filter(limit => limit.staffId === staffId),
    grants: [],
  } : data;
  const props = {settings,save,busy:loading || operations.disabled};
  return <Stack spacing={2}>
    <WorkNotice operations={operations}/>
    {!staffId && (showRules || seen.includes('rules') || seen.includes('all')) &&
      <Box hidden={!showRules}><Rules {...props} ruleDate={ruleDate} targetStaff={targetStaff} onOpenIndividual={onOpenIndividual}/></Box>}
    {(showIndividual || seen.includes('individual') || seen.includes('all')) &&
      <Stack spacing={2} hidden={!showIndividual} sx={{ '&[hidden]': { display: 'none' } }}>
        <Holidays {...props} staffId={staffId} ruleDate={ruleDate} targetStaff={targetStaff} holidayRequest={holidayRequest}/>
        <LeaveSettings {...props} staffId={staffId}/>
        <LimitSettings {...props} fixedStaff={staffId}/>
      </Stack>}
  </Stack>;
}
