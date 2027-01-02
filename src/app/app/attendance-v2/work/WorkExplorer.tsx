'use client';

import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { z } from 'zod';
import EventNoteIcon from '@mui/icons-material/EventNote';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import RefreshIcon from '@mui/icons-material/Refresh';
import { Alert, Box, Divider, IconButton, Stack, Tab, Tabs, Tooltip, Typography } from '@/components/ui/mui';
import {
  AppButton, AppTextField, DataTable, DateTimeField, FormPageSkeleton, InnerPageHeader,
  MonthField, PageBody, PageLayout, SectionCard, SelectField, type DataTableColumn,
} from '@/components/ui';
import { readWork } from '@/app/actions/attendanceWork';
import { useWorkspace } from '@/context/WorkspaceContext';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import { captureWorkspaceSession } from '@/utils/workspaceSessionBoundary';
import { useAttendancePermission } from '@/features/attendance/AttendanceNavigation';
import { WorkCalendar } from '@/features/attendance/work/WorkCalendar';
import { staffAttendanceHref } from '@/features/attendance/work/sourceLocation';
import { attendanceNavigation, destinations, listLocation } from '@/features/attendance/navigation';
import { payrollHref, payrollLocation } from '@/features/attendance/payroll/location';
import { validMonth } from '@/features/attendance/payroll/presentation';
import { workQuery, type InternalReview, type WorkDay, type WorkPage, type WorkQuery, type WorkStaff } from '@/features/attendance/work/contract';
import { dateShift, dayLabel, duration, hasPendingApproval, jstInput, monthOf, monthRange, shortDate, timestamp, todayJst, workDayPresentation } from '@/features/attendance/work/format';
import { InternalReviewForm } from '@/features/attendance/work/InternalReviewForm';
import { WorkNotice, useWorkOperations, type WorkOperations } from '@/features/attendance/work/WorkOperations';
import { BulkConfirmation, BulkRosterActions, PeriodOverview } from './PeriodOverview';
import { DayDetails } from './DayDetails';
import { WorkLimits } from './WorkLimits';

const noOp = () => {};
const uuid = (value:string|null) => z.uuid().safeParse(value).success && value ? value : '';
const validDate = (value:string|null) => z.iso.date().safeParse(value).success && value ? value : '';

// pushState updates the URL before Next renders the new search params. A
// fast edit in that gap used the previous day's form, which is keyed by date.
// Read the same URL synchronously for the selected button and the form.
const workLocation = new EventTarget();
function subscribeLocation(changed:()=>void) {
  workLocation.addEventListener('change',changed);
  window.addEventListener('popstate',changed);
  return () => {
    workLocation.removeEventListener('change',changed);
    window.removeEventListener('popstate',changed);
  };
}
const locationSearch = () => window.location.search;

function navigate(params:Record<string,string>) {
  const url = new URL(window.location.href);
  for (const [key,value] of Object.entries(params)) {
    if (value) url.searchParams.set(key,value);
    else url.searchParams.delete(key);
  }
  window.history.pushState(null,'',url.pathname+url.search);
  workLocation.dispatchEvent(new Event('change'));
}

function PeriodPicker({query,compact,onMove,children}:{
  query:WorkQuery;compact:boolean;onMove:(range:{start:string;end:string})=>void;children?:ReactNode;
}) {
  // Reset only the draft on period changes, keeping the active control mounted.
  const current = {period:query.start+'/'+query.end,start:query.start,last:dateShift(query.end,-1)};
  const [draft,setDraft] = useState(current);
  if (draft.period!==current.period) setDraft(current);
  const {start,last} = draft;
  const valid = validDate(start) && validDate(last) && start<=last && Date.parse(last)-Date.parse(start)<62*86_400_000;
  function move(range:{start:string;end:string}) {
    if (range.start===query.start && range.end===query.end) setDraft(current);
    onMove(range);
  }
  const month = monthOf(query.start);
  const range = <>
    <Box sx={{width:'min(100%, 11rem)'}}>
      <DateTimeField kind="date" label="期間開始" value={start} onChange={e=>setDraft({...draft,start:e.target.value})}/>
    </Box>
    <Box sx={{width:'min(100%, 11rem)'}}>
      <DateTimeField kind="date" label="期間終了（当日を含む）" value={last} onChange={e=>setDraft({...draft,last:e.target.value})}
        slotProps={{inputLabel:{sx:{maxWidth:'calc(133% - 28px)'}}}}/>
    </Box>
    <AppButton variant="outlined" disabled={!valid} onClick={()=>move({start,end:dateShift(last,1)})}>この期間を表示</AppButton>
    <AppButton variant="text" onClick={()=>move(monthRange(month))}>月全体</AppButton>
    <AppButton variant="text" onClick={()=>move({start:query.start,end:dateShift(query.start,7)})}>開始日から7日間</AppButton>
    {!valid && <Typography variant="body2" color="error">1〜62日の期間を入力してください。</Typography>}
  </>;
  return <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" columnGap={compact?0.5:1} rowGap={compact?0.5:'0.75rem'}
    sx={{'@container (max-width: 19rem)':{rowGap:'0.75rem'}}}>
    <Tooltip title="前月"><IconButton aria-label="前月" onClick={()=>move(monthRange(month,-1))}><ChevronLeftIcon /></IconButton></Tooltip>
    <Box sx={{width:'clamp(min(100%, 8rem), calc(100% - 7rem), 13rem)'}}>
      <MonthField label="対象月" value={month} helperText={month.replace('-','年')+'月'}
        sx={{width:'100%','& .MuiFormHelperText-root':{display:'none','@container (max-width: 20rem)':{display:'block'}}}}
        onChange={e=>{if (validMonth(e.target.value)) move(monthRange(e.target.value));}}/>
    </Box>
    <Tooltip title="翌月"><IconButton aria-label="翌月" onClick={()=>move(monthRange(month,1))}><ChevronRightIcon /></IconButton></Tooltip>
    {children}
    <AppButton variant="text" onClick={()=>move(monthRange(monthOf(todayJst())))}>今月</AppButton>
    {compact ? <Box component="details" sx={{'& > summary':{display:'list-item',lineHeight:1.75}}}>
      <summary>期間を指定{query.start!==monthRange(month).start || query.end!==monthRange(month).end
        ? '　'+query.start+'〜'+dateShift(query.end,-1) : ''}</summary>
      <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" spacing="0.75rem" pt={1}>{range}</Stack>
    </Box> : range}
  </Stack>;
}

// A single in-tab return from one original. Like the personal history
// position it expires with the session. Names never enter the URL or storage.
type ListPosition = { id:string; top:number };
type SourcePosition = { key:string; historyKey?:string; sourceId:string; filter:string; position:ListPosition|null; expires:number };
const fromOriginal = new WeakMap<AbortSignal,SourcePosition>();

function setSourcePosition(position:Omit<SourcePosition,'expires'>) {
  fromOriginal.set(captureWorkspaceSession(),{...position,expires:Date.now()+30*60_000});
}

function getSourcePosition(key:string) {
  const saved = fromOriginal.get(captureWorkspaceSession());
  return saved && (saved.key===key || saved.historyKey===key) && saved.expires>Date.now() ? saved : null;
}

type WorkStatus = '' | 'attention' | 'pending' | 'ready';
type WorkMode = 'daily' | 'closing' | 'actuals';

function validMode(value:string|null):value is WorkMode {
  return value==='daily' || value==='closing' || value==='actuals';
}

function WorkModes({mode,onChange}:{mode:WorkMode;onChange:(value:WorkMode)=>void}) {
  return <Tabs value={mode} onChange={(_,value:WorkMode)=>onChange(value)}
    variant="scrollable" scrollButtons="auto" aria-label="勤怠管理の目的" sx={{borderBottom:1,borderColor:'divider'}}>
    <Tab value="daily" label="日々の確認" id="work-mode-daily" aria-controls="work-mode-panel"/>
    <Tab value="closing" label="期間締め" id="work-mode-closing" aria-controls="work-mode-panel"/>
    <Tab value="actuals" label="勤務実績" id="work-mode-actuals" aria-controls="work-mode-panel"/>
  </Tabs>;
}

// attendance_day_input gives these holds priority over pending. The roster
// omits sources, so keep these days discoverable without counting approvals.
const sourceCheckReasons = new Set(['correction_changed','source_conflict','claim_conflict','interrupted_break']);

function rosterRow(staff:WorkStaff,reviews:InternalReview[],today:string,start:string,end:string) {
  const active = staff.days.filter(d=>d.status!=='excluded');
  const confirmed = active.filter(d=>d.status==='ready' && d.workedSeconds!==null);
  const seconds = confirmed.reduce((sum,d)=>sum+(d.workedSeconds ?? 0),0);
  const attention = active.filter(d=>workDayPresentation(d,today).attention);
  const held = attention.length;
  const awaiting = active.filter(hasPendingApproval).length;
  const checkSources = active.some(d=>d.status==='held' && !d.sources.length && !d.pending.length &&
    sourceCheckReasons.has(d.reason ?? ''));
  const internal = reviews.filter(r=>r.staffId===staff.id && r.status==='pending').length;
  const pending = awaiting>0 || internal>0;
  const missing = staff.manage && new Set(staff.days.filter(d=>start<=d.workDate && d.workDate<end).map(d=>d.workDate)).size
    !== (Date.parse(end)-Date.parse(start))/86_400_000;
  const ready = !missing && !held && !pending;
  return {
    staff, held, attention, awaiting, checkSources, internal, pending, ready, missing,
    total: !staff.manage ? '内勤承認のみ' : missing && !active.length ? '未取得' : !active.length ? '対象外' : !confirmed.length ? '確認済みなし'
      : duration(seconds)+(!missing && confirmed.length===active.length?'':'（一部）'),
  };
}
type RosterRow = ReturnType<typeof rosterRow>;

function rosterRows(data:WorkPage & {reviews:InternalReview[]},status:WorkStatus,today:string,start:string,end:string) {
  return data.staff.map(s=>rosterRow(s,data.reviews,today,start,end))
    .filter(r=>status==='attention' ? r.held || r.pending :
      status==='pending' ? r.pending || r.checkSources : !status || r.ready);
}

// Concise reasons for directing someone to the existing day detail. A
// roster's projection omits source records, so never guess which approval
// or original is needed from the day-level reason alone.
function dailyReason(day:WorkDay,today:string) {
  const label = dayLabel(day,today);
  if (label==='承認待ち') return '承認待ちを確認';
  if (day.reason==='planned') return '予定のみ・実績を確認';
  if (day.reason==='unconfirmed') return '勤務の有無を確認';
  if (sourceCheckReasons.has(day.reason ?? '')) return '原本・実績の差異を確認';
  if (day.reason==='continuation') return '前日の勤務・補完を確認';
  if (day.reason==='rules') return '勤務規則を確認';
  if (day.reason==='external' || day.reason==='external_conflict') return '他社勤務を確認';
  if (day.reason==='leave_conflict' || day.reason==='leave_coverage' || day.reason==='schedule_changed') return '休暇・予定を確認';
  if (day.reason==='nonwork_conflict') return '非勤務・実績の重複を確認';
  return label==='要確認' ? '勤務内容を確認' : '承認状況を確認';
}

function DailyTasks({row,today,onOpen}:{row:RosterRow;today:string;onOpen:(id:string,day:string)=>void}) {
  const {staff,attention,internal} = row;
  const action = (day:WorkDay) => <Box component="li" key={day.workDate} sx={{listStyle:'none'}}>
    <AppButton variant="text" sx={{textAlign:'left',justifyContent:'flex-start',px:0,whiteSpace:'normal'}}
      aria-label={staff.name+' '+day.workDate+' '+dailyReason(day,today)} onClick={()=>onOpen(staff.id,day.workDate)}>
      {shortDate(day.workDate)}　{dailyReason(day,today)}
    </AppButton>
  </Box>;
  if (!attention.length && !internal) return null;
  return <Stack spacing={0.25}>
    {attention.length>0 && <Box component="ul" sx={{m:0,p:0}}>{attention.slice(0,2).map(action)}</Box>}
    {attention.length>2 && <Box component="details">
      <summary>ほか{attention.length-2}日</summary>
      <Box component="ul" sx={{m:0,p:0}}>{attention.slice(2).map(action)}</Box>
    </Box>}
    {internal>0 && <AppButton variant="text" sx={{justifyContent:'flex-start',px:0}}
      aria-label={staff.name+' 内勤承認待ち '+internal+'件を確認'} onClick={()=>onOpen(staff.id,'')}>
      内勤承認待ち {internal}件を確認
    </AppButton>}
  </Stack>;
}

// A wide roster is only retained after opening someone from the authorized
// list. Direct links from payroll or originals never cause a wider read.
function RosterPane({rows,selected,onOpen}:{rows:RosterRow[];selected:string;onOpen:(id:string,day:string)=>void}) {
  return <Stack component="nav" aria-label="表示中の職員" divider={<Divider/>} sx={{display:'none',minWidth:0,pr:2,borderRight:1,borderColor:'divider',
    '@container (min-width: 88rem)':{display:'flex'}}}>
    {rows.map(({staff,total,held,awaiting,checkSources,internal})=><AppButton variant="text" key={staff.id}
      data-work-staff={staff.id} aria-current={selected===staff.id ? 'true':undefined}
      sx={{flexDirection:'column',alignItems:'flex-start',textAlign:'left',py:1,
        '&[aria-current]':{bgcolor:'action.selected',fontWeight:600}}}
      onClick={()=>{if (selected!==staff.id) onOpen(staff.id,'');}}>
      <span>{staff.name}{rows.some(r => r.staff.id !== staff.id && r.staff.name === staff.name) && '（' + staff.id.slice(-8) + '）'}</span>
      <Typography component="span" variant="body2" color="text.primary">
        {total}{held>0 && '　要対応 '+held+'日'}{awaiting>0 && '　承認待ち '+awaiting+'日'}
        {checkSources && '　原本確認'}{internal>0 && '　内勤承認待ち '+internal+'件'}
      </Typography>
    </AppButton>)}
  </Stack>;
}

function WorkTable({data,rows,query,focus,status,mode,onFilter,onOpen,operations,today}:{
  data:WorkPage & {reviews:InternalReview[]}; rows:RosterRow[]; query:WorkQuery; focus:string;
  status:WorkStatus; mode:WorkMode; onFilter:(name:string)=>void; onOpen:(id:string,day:string)=>void;
  operations:WorkOperations; today:string;
}) {
  const [name,setName] = useState(query.filter);
  const [group,setGroup] = useState(query.group);
  const dates = data.staff.find(s=>s.days.length)?.days.map(d => d.workDate) ?? [];
  const roster = rows.map(r=>r.staff);
  const nameOf = ({staff:s}:RosterRow) => <Stack alignItems="flex-start">
    <AppButton variant="text" data-work-staff={s.id} onClick={()=>onOpen(s.id,'')}
      aria-describedby={'identity-'+s.id} sx={{overflowWrap:'anywhere',px:0}}>{s.name}</AppButton>
    <Typography id={'identity-'+s.id} variant="caption" color="text.secondary">
      {s.mine?'本人　':''}{s.group}{roster.some(other => other.id !== s.id && other.name === s.name) && '　識別番号 ' + s.id.slice(-8)}
    </Typography>
  </Stack>;
  const state = ({ready,held,awaiting,checkSources,internal,missing,staff}:RosterRow) => <Stack>
    {held ? '要対応 '+held+'日' : missing ? '勤務情報の一部が未取得' : staff.manage && ready ? '日々の要対応なし' : !internal && '内勤承認待ちなし'}
    {held>0 && missing && <Typography variant="body2">勤務情報の一部が未取得</Typography>}
    {awaiting>0 && <Typography variant="body2">うち承認待ち {awaiting}日</Typography>}
    {checkSources && <Typography variant="body2">原本の承認状況は日別で確認</Typography>}
    {internal>0 && <Typography variant="body2">内勤原本の承認待ち {internal}件</Typography>}
  </Stack>;
  const cell = ({staff:s}:RosterRow) => {
    const d = s.days.find(d=>d.workDate===focus);
    if (!d || d.status==='excluded') return '—';
    const label = dayLabel(d,today);
    return <AppButton variant="text" sx={{px:0}} aria-label={s.name+' '+d.workDate+' '+label}
      onClick={()=>onOpen(s.id,d.workDate)}>
      {label}{d.workedSeconds!==null && !d.nonwork && (d.status==='held'?'　反映済み ':'　実働 ')+duration(d.workedSeconds)}
      {Boolean(d.plannedSeconds) && '　予定 '+duration(d.plannedSeconds)}
    </AppButton>;
  };
  // Closing readiness is only available for one selected employee.
  // A ready daily roster cannot prove a period is ready to seal.
  const periodAction = ({staff:s}:RosterRow) => s.manage ?
    <AppButton variant="text" onClick={()=>onOpen(s.id,'')}
      aria-label={s.name+' 締め状態を確認'}>締め状態を確認</AppButton> : '内勤承認のみ';
  const dailySummary = (() => {
    const count = rows.reduce((n,row)=>n+row.held,0);
    const internal = rows.reduce((n,row)=>n+row.internal,0);
    return <>
      <Typography component="p" variant="subtitle1" sx={{m:0}}>
        {rows.length===0 ? '表示中の職員はいません。' : count || internal ?
          <>要対応 {count}日{internal>0 && '　内勤承認待ち '+internal+'件'}</>
          : '表示中の取得済み勤務・内勤承認に要対応はありません。'}
      </Typography>
      <Typography variant="body2" color="text.secondary">
        このページ・絞り込み後の職員が対象です。承認済み原本は自動集計されます。
        {internal>0 && ' 内勤承認待ちは要対応日に含まれる場合があります。'}
        {rows.some(row=>row.missing) && ' 未取得の日は件数に含めていません。'}
      </Typography>
    </>;
  })();
  const columns: DataTableColumn<RosterRow>[] = [
    {key:'name',header:'職員',render:nameOf},
    {key:'total',header:'確認済み実働',render:r=>r.total},
    {key:'status',header:'日々の確認状況',render:state},
    ...(mode==='daily' ? [{key:'tasks',header:'確認する日・理由',render:(row:RosterRow)=><DailyTasks row={row} today={today} onOpen={onOpen}/>}]
      : mode==='closing' ? [{key:'period',header:'期間締め（詳細で取得）',render:periodAction}]
      : dates.length ? [{key:'day',header:shortDate(focus),render:cell}] : []),
  ];
  return <SectionCard sx={{pt:1}}>
    <Stack spacing={1.5}>
      <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" columnGap={2}>
        <Typography id="work-roster" tabIndex={-1} component="h1" variant="h6">
          {mode==='daily'?'日々の確認':mode==='closing'?'締める職員を選ぶ':'職員別の勤務実績'}
        </Typography>
        <Typography variant="body2" role="status">
          {query.start}〜{dateShift(query.end,-1)}　対象{data.count}人・このページ{data.staff.length}人中{rows.length}人を表示
        </Typography>
      </Stack>
      {mode==='daily' && <Box role="status">{dailySummary}</Box>}
      {mode==='closing' && <Typography variant="body2" color="text.secondary">
        給与期間が終わった職員を選び、正確な対象期間の締め状態を確認します。
        一覧から締め可否・締め済みは判定できません。
      </Typography>}
      <Box component="form" onSubmit={e=>{e.preventDefault();onFilter(name.trim());navigate({group,page:''});}}
        sx={{display:'flex',flexWrap:'wrap',gap:1,alignItems:'center','& > *':{flex:'1 1 10rem'}}}>
        <AppTextField label="職員名" value={name} onChange={e=>setName(e.target.value)} slotProps={{htmlInput:{maxLength:100}}}/>
        {data.groups.length>0 && <SelectField label="担当グループ" value={group} onChange={setGroup}
          options={[{value:'',label:'すべて'},...data.groups.map(g=>({value:g.id,label:g.name}))]}/>}
        <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1}>
          <AppButton type="submit" variant="outlined">絞り込む</AppButton>
          <AppButton type="button" variant="text" onClick={()=>{
            setName('');setGroup('');onFilter('');navigate({group:'',page:'',workStatus:''});
          }}>解除</AppButton>
        </Stack>
        <SelectField label="状態（このページ）" native value={status} onChange={workStatus=>navigate({workStatus})}
          sx={{flexBasis:'12rem'}}
          options={[{value:'',label:'すべて'},{value:'attention',label:'要対応'},{value:'pending',label:'承認待ち・原本確認'},
            {value:'ready',label:'要対応なし'}]}/>
        {mode==='actuals' && dates.length>0 && <SelectField label="一覧の日付" options={dates.map(d=>({value:d,label:shortDate(d)}))}
          value={focus} onChange={day=>navigate({day})}/>}
      </Box>
      <DataTable rows={rows} columns={columns} getRowKey={r=>r.staff.id} minWidth={520}
        emptyTitle="該当する職員がいません" emptyDescription="期間・職員名・担当範囲・表示中の状態を確認してください。"
        mobileCardRender={r=><Stack alignItems="flex-start" spacing={0.5}>
          {nameOf(r)}
          <Typography variant="body2">{r.staff.manage && '確認済み実働　'}{r.total}</Typography>
          {state(r)}
          {mode==='daily' ? <DailyTasks row={r} today={today} onOpen={onOpen}/>
            : mode==='closing' ? periodAction(r)
            : r.staff.days.length>0 && <Box>{shortDate(focus)}　{cell(r)}</Box>}
        </Stack>}/>
      {(query.page>0 || data.count>12) && <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" spacing={1}>
        <Tooltip title="前のページ"><span><IconButton aria-label="前のページ" disabled={query.page===0}
          onClick={()=>navigate({page:String(query.page-1)})}><ChevronLeftIcon /></IconButton></span></Tooltip>
        <Typography>{query.page+1} / {Math.max(1,Math.ceil(data.count/12))}</Typography>
        <Tooltip title="次のページ"><span><IconButton aria-label="次のページ" disabled={(query.page+1)*12>=data.count}
          onClick={()=>navigate({page:String(query.page+1)})}><ChevronRightIcon /></IconButton></span></Tooltip>
      </Stack>}
      {data.enabled && <BulkRosterActions key={[query.start,query.end,query.page,status].join('/')}
        roster={roster} reviews={data.reviews} today={today} operations={operations} start={query.start} end={query.end}/>}
    </Stack>
  </SectionCard>;
}


function InternalList({reviews,operations}:{reviews:InternalReview[]; operations:WorkOperations}) {
  if (!reviews.length) return null;
  const canReview = reviews.some(r=>r.review);
  const waiting = reviews.filter(r=>r.status==='pending').length;
  return <SectionCard>
    <Typography id="work-internal-reviews" tabIndex={-1} variant="h6" component="h2">{canReview ? '内勤の承認・差戻し':'内勤の申請状況'}</Typography>
    <Typography variant="body2">承認待ち {waiting}件　原本の承認後に実働へ反映されます。</Typography>
    <Stack divider={<Divider/>} spacing={2} mt={2}>
      {reviews.map((r,i)=><details key={r.id} id={'work-review-'+i} open={r.status!=='approved'} data-testid="internal-review">
        <summary>{r.name}（{r.staffId.slice(-8)}）　{timestamp(r.startAt)} 〜 {timestamp(r.endAt)}（{r.hours}時間）
          <Typography component="span" variant="body2">　{r.status==='approved'?'承認済み':r.status==='remanded'?'差戻し':'承認待ち'}</Typography></summary>
        <InternalReviewForm key={r.pin} review={r} operations={operations}/>
      </details>)}
    </Stack>
  </SectionCard>;
}

function useAttendanceList(org:string,query:WorkQuery,valid:boolean) {
  // When this pane reopens, wait for a new authorized response, even when
  // the previous selection had exactly the same staff and dates.
  const [read,setRead] = useState({valid,version:0});
  if (read.valid!==valid) setRead({valid,version:read.version+1});
  const {start,end,selected,employee,filter,group,page} = query;
  const load = useCallback(()=>readActionResult(readWork(org,{start,end,selected,employee,filter,group,page})),
    [org,start,end,selected,employee,filter,group,page]);
  return useRecordQuery({organizationId:valid?org:undefined,queryKey:JSON.stringify([read.version,query]),load,empty:null,onError:noOp});
}

export type DayPickerProps = {
  days: WorkDay[];
  focus: string;
  today: string;
  start: string;
  end: string;
  onDay: (day: string) => void;
  view: 'calendar' | 'list';
  onView: (view: 'calendar' | 'list') => void;
};
type ExplorerProps = {
  employee: boolean;
  embedded?: boolean;
  DayPickerComponent?: ComponentType<DayPickerProps>;
};

function WorkList({org,identity,employee,embedded,DayPickerComponent=WorkCalendar}:ExplorerProps & {org:string;identity:string}) {
  const access = useAttendancePermission();
  const path = usePathname();
  const routed = useSearchParams();
  const search = useSyncExternalStore(subscribeLocation,locationSearch,()=>routed.toString());
  const params = new URLSearchParams(search);
  const today = todayJst();
  const date = validDate(params.get('day'));
  const fallback = monthRange(monthOf(date || today));
  const start = validDate(params.get('start')) || fallback.start;
  const end = validDate(params.get('end')) || fallback.end;
  const selected = employee ? '' : uuid(params.get('staff'));
  const group = employee ? '' : uuid(params.get('group'));
  const page = employee ? 0 : Math.max(0,Number(params.get('page'))||0);
  // Staff names are confined to this organization-scoped component. Never put them in browser history.
  const [filter,setFilter] = useState('');
  const status = employee || params.getAll('workStatus').length!==1 ? '' : params.get('workStatus');
  const workStatus = status==='attention' || status==='pending' || status==='ready' ? status : '';
  const payroll = payrollLocation(params);
  const fromPayroll = !employee && validMonth(params.get('payrollMonth') ?? undefined);
  const rawMode = params.get('workMode');
  const mode:WorkMode = employee ? 'actuals' : params.getAll('workMode').length===1 && validMode(rawMode) ? rawMode :
    fromPayroll ? 'closing' : date ? 'actuals' : 'daily';
  const closeStart = validDate(params.get('closeStart'));
  const closeEnd = validDate(params.get('closeEnd'));
  const dependency = !employee && selected && params.getAll('closeStart').length===1 &&
    params.getAll('closeEnd').length===1 && closeStart && closeEnd && closeStart<closeEnd &&
    Date.parse(closeEnd)-Date.parse(closeStart)<=62*86_400_000 ? {start:closeStart,end:closeEnd} : null;
  // Only a visit to an out-of-range closing dependency creates a return
  // coordinate. Ordinary period selection remains available when entering
  // from payroll. The payroll row identifies the return target independently
  // and its nominal period is not necessarily the displayed work range.
  const returnPeriod = dependency;
  const outsideClosingPeriod = Boolean(returnPeriod && (returnPeriod.start!==start || returnPeriod.end!==end));
  const payrollOrigin = fromPayroll && payroll.row && !outsideClosingPeriod;
  const invalidTarget = !employee && (
    (params.has('staff') && (!selected || params.getAll('staff').length!==1))
    || (params.has('payrollRow') && (!selected || payroll.row?.split('/')[0]!==selected))
  );
  const query = {start,end,selected,employee,filter,group,page};
  const operations = useWorkOperations(org);
  const valid = !invalidTarget && workQuery.safeParse(query).success;
  const detail = Boolean(selected || employee);
  const view = params.get('view')==='list' ? 'list':'calendar';
  const positionKey = (day:string|null) => JSON.stringify([identity,employee ? access.staffId : access,path,selected,start,end,group,page,workStatus,view,mode,dependency?.start,dependency?.end,day]);
  const [restored,setRestored] = useState(()=>params.getAll('day').length>1 ? null : getSourcePosition(positionKey(params.get('day'))));
  const sourceFocus = useRef(restored);
  // The same authorized page remains mounted while inspecting a member.
  // Container queries, not extra server calls, toggle the adjacent roster.
  const [browsing,setBrowsing] = useState(false);
  const parallel = browsing && !fromPayroll;
  const roster = useAttendanceList(org,{...query,selected:''},valid && !employee && (!selected || parallel));
  const person = useAttendanceList(org,{...query,filter:'',group:'',page:0},valid && detail);
  const {data,loading,error,refresh} = detail ? person : roster;
  const staff = employee ? data?.staff.find(person=>person.mine) : data?.staff.find(person=>person.id===selected);
  // The server has already applied the workspace, range, name and group
  // limits. Only this page contains daily states. Scope its actions too.
  const rows = roster.data ? rosterRows(roster.data,workStatus,today,start,end) : [];
  const beside = parallel && staff && rows.some(r=>r.staff.id===staff.id);
  const reviews = data?.reviews.filter(r=>detail
    ? r.staffId===staff?.id : rows.some(row=>row.staff.id===r.staffId)) ?? [];
  const visible = (d:string) => start<=d && d<end;
  const todayAvailable = !staff || staff.days.some(d=>d.workDate===today && d.status!=='excluded');
  const focus = date && visible(date) ? date : visible(today) && todayAvailable ? today :
    staff?.days.find(d=>d.workedSeconds)?.workDate ?? staff?.days.find(d=>d.status!=='excluded')?.workDate ?? start;
  // Browser Back may omit the default day. Check the day again after readWork.
  const returnKey = positionKey(focus);
  if (restored && (!loading || !valid || !selected)) {
    setRestored(null);
    if (staff && restored.key===returnKey) setFilter(restored.filter);
  }
  const day = staff?.days.find(d=>d.workDate===focus);
  const activeStart = staff?.from && start<staff.from ? staff.from : start;
  const activeEnd = staff?.until && end>staff.until ? staff.until : end;
  const staffHeader = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [closedDay,setClosedDay] = useState('');
  const panelKey = staff ? staff.id + '/' + focus : '';
  const showDay = Boolean(day && closedDay!==panelKey && (mode!=='closing' || date));
  const sourceParams = new URLSearchParams(params);
  sourceParams.set('start',start);
  sourceParams.set('end',end);
  if (!employee) sourceParams.set('workMode',mode);
  const returnHref = path+'?'+sourceParams;
  const staffLink = !employee && staff && access.owner ? staffAttendanceHref(focus,returnHref) : null;
  const ruleSettingsHref = (() => {
    if (!staff?.period || !data?.canConfigure) return undefined;
    const saved = listLocation(path,sourceParams);
    if (!saved) return undefined;
    const settings = new URLSearchParams(saved.split('?')[1]);
    settings.set('day',focus);
    settings.set('fromWork','work');
    settings.set('settingsPane','rules');
    settings.set('ruleDate',staff.period.checkDate ?? start);
    return destinations.workSettings+'?'+settings;
  })();
  const position = useRef<ListPosition|null>(null);
  const closingFocus = useRef<'day'|'closing'|null>(null);
  function rememberSource(sourceId:string) {
    if (!staff) return;
    const historyKey = params.has('day') ? undefined : positionKey(null);
    setSourcePosition({key:returnKey,historyKey,sourceId,filter,position:position.current});
  }
  const previous = useRef('');
  function openStaff(id:string,day:string) {
    position.current = {id,top:position.current?.top ?? document.querySelector('[data-work-scroll]')?.scrollTop ?? 0};
    setBrowsing(true);
    setClosedDay('');
    const targetDay = day || (mode==='closing'?'':date);
    navigate({staff:id,day:targetDay,view:selected && view==='list' ? 'list':'',
      ...(mode==='daily' && targetDay ? {workMode:'daily'} : {}),
      // A dependency visit always belongs to the employee who opened it.
      ...(selected && selected!==id ? {closeStart:'',closeEnd:''} : {})});
  }
  useLayoutEffect(()=>{fromOriginal.delete(captureWorkspaceSession());},[]);
  useLayoutEffect(()=>{
    if (loading && valid) return;
    const returned = sourceFocus.current?.key===returnKey ? sourceFocus.current : null;
    sourceFocus.current = null;
    if (!data) return;
    if (detail) {
      if (!staff) return;
      if (previous.current===staff.id) {
        const requested = closingFocus.current;
        closingFocus.current = null;
        const target = requested==='day' ? panel.current?.querySelector('h2') :
          requested==='closing' ? document.getElementById('work-period') : null;
        target?.focus({preventScroll:true});
        target?.scrollIntoView?.({block:'start'});
        return;
      }
      previous.current = staff.id;
      // A deep link from a source or salary line targets the day itself.
      if (returned) position.current = returned.position;
      else if (position.current) position.current = {...position.current,id:staff.id};
      const original = returned && panel.current?.querySelector<HTMLElement>('[data-work-source="'+returned.sourceId+'"]');
      const target = original || (date && showDay ? panel.current?.querySelector('h2') :
        employee ? null : staffHeader.current?.querySelector('h1'));
      target?.focus({preventScroll:true});
      const body = document.querySelector('[data-work-scroll]');
      if (target && body && !original && picker.current && panel.current &&
        picker.current.getBoundingClientRect().top===panel.current.getBoundingClientRect().top) {
        body.scrollTop = 0;
      } else target?.scrollIntoView?.({block:original?'center':'start'});
    } else if (previous.current || position.current) {
      const id = position.current?.id ?? previous.current;
      const target = document.querySelector<HTMLElement>('[data-work-staff="'+id+'"]');
      const body = document.querySelector('[data-work-scroll]');
      if (body && position.current) body.scrollTop = position.current.top;
      const restore = target ?? document.getElementById('work-roster');
      restore?.focus({preventScroll:true});
      restore?.scrollIntoView?.({block:'nearest'});
      position.current = null;
      previous.current = '';
    }
  },[data,detail,staff,date,showDay,employee,returnKey,loading,valid]);
  function chooseDay(value:string) {
    setClosedDay('');
    navigate({day:value,...(!employee && mode==='daily' ? {workMode:mode}: {})});
    requestAnimationFrame(() => {
      const details = panel.current;
      if (!details || details.dataset.day!==value) return;
      details.querySelector('h2')?.focus({preventScroll:true});
      const rect = details.getBoundingClientRect();
      if (rect.top<0 || (picker.current && rect.top>=picker.current.getBoundingClientRect().bottom)) {
        details.scrollIntoView?.({block:'start'});
      }
    });
  }
  function closeDay() {
    setClosedDay(panelKey);
    const target = picker.current?.querySelector<HTMLElement>('[data-work-date][aria-pressed="true"]:not(:disabled)');
    (target ?? picker.current)?.focus();
  }
  function backToRoster() {
    const day = visible(date)?date:'';
    // Preserve the current purpose even when the payroll return coordinates
    // (which made closing the default) are removed, and avoid adding a mode
    // to legacy links when the same choice can already be inferred.
    const workMode = params.has('workMode') || mode!==(day?'actuals':'daily') ? mode : '';
    navigate({staff:'',day,view:'',payrollMonth:'',payrollStaff:'',payrollPage:'',payrollPeriod:'',
      payrollStatus:'',payrollRow:'',payrollStatement:'',payrollDay:'',closeStart:'',closeEnd:'',workMode});
  }
  function movePeriod(range:{start:string;end:string}) {
    navigate({...range,day:'',page:'',...(!employee ? {workMode:mode}: {})});
  }
  function returnToClosingPeriod() {
    if (returnPeriod) {
      closingFocus.current = 'closing';
      navigate({...returnPeriod,day:'',closeStart:'',closeEnd:'',workMode:'closing'});
    }
  }
  function checkClosingDay(value:string) {
    if (visible(value)) {
      chooseDay(value);
      return;
    }
    // The dependent date is not a new payroll period; keep the exact
    // original closing range and leave closing unavailable until return.
    setClosedDay('');
    closingFocus.current = 'day';
    navigate({...monthRange(monthOf(value)),day:value,closeStart:start,closeEnd:end,workMode:'closing'});
  }
  const compactPersonal = Boolean(employee && embedded);
  const reload = <Tooltip title="勤務実績を更新"><span>
    <IconButton aria-label="勤務実績を更新" disabled={loading || operations.busy} onClick={()=>{
      void refresh();
      if (beside) void roster.refresh();
    }}><RefreshIcon /></IconButton>
  </span></Tooltip>;
  const reviewPending = reviews.filter(r=>r.status==='pending').length;
  const reviewLink = reviews.length>0 && <AppButton variant="text" onClick={()=>document.getElementById('work-internal-reviews')?.focus()}>
    {employee?'内勤申請を確認':reviewPending ? '内勤承認待ち '+reviewPending+'件を確認':'内勤履歴'}
  </AppButton>;
  return <Stack spacing={compactPersonal?0.5:1.5} sx={{minWidth:0,containerType:'inline-size',maxWidth:detail?'176rem':'87rem',overflowWrap:'anywhere',
    '& summary':{cursor:'pointer',py:1,minHeight:44},
    '& input':{minWidth:0},'& .MuiFormControl-root':{minWidth:0}}}>
    {!employee && <WorkModes mode={mode} onChange={value=>{setClosedDay('');navigate({workMode:value});}}/>}
    <Stack spacing={compactPersonal?0.5:1.5} sx={{minWidth:0}} {...(!employee && {
      role:'tabpanel',id:'work-mode-panel','aria-labelledby':'work-mode-'+mode,
    })}>
    <SectionCard sx={{pb:0}}>
      <PeriodPicker query={query} compact onMove={movePeriod}>
        {reload}
        {compactPersonal && reviewLink}
      </PeriodPicker>
      {!compactPersonal && (selected || invalidTarget || reviewLink || outsideClosingPeriod) && <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
        {(selected || invalidTarget) && <AppButton variant="text" onClick={backToRoster}>職員一覧へ戻る</AppButton>}
        {fromPayroll && selected && !invalidTarget && attendanceNavigation(access).paths.has(destinations.payroll) &&
          <AppButton variant="text" LinkComponent={Link} href={payrollHref(payroll)}>給与管理へ戻る</AppButton>}
        {staffLink && <AppButton variant="text" LinkComponent={Link} href={staffLink}>所属・在籍期間を確認</AppButton>}
        {reviewLink}
        {outsideClosingPeriod && staff && <AppButton variant="outlined" onClick={returnToClosingPeriod}>
          元の締め期間に戻る
        </AppButton>}
      </Stack>}
    </SectionCard>
    {!valid ? <Alert severity="warning">期間または条件を確認してください。</Alert> : error ?
      <Alert severity="error" action={needsActionRecovery(error) ? <RecoveryLogoutButton/> :
        <AppButton variant="text" onClick={()=>void refresh()}>再試行</AppButton>}>{getActionErrorMessage(error)}</Alert> :
      !data ? <FormPageSkeleton/> : <>
        {!data.enabled && <Alert severity="info">勤怠・給与は停止中です。原本の承認と既存履歴の参照はできます。</Alert>}
        <WorkNotice operations={operations}/>
        {detail && !staff && <Alert severity="info">対象の職員が見つかりません。</Alert>}
        {staff && <Box ref={staffHeader} sx={{minWidth:0}}>
          <Stack spacing={1}>
            <Typography tabIndex={-1} variant="h6" component="h1">{staff.name}　{staff.group}</Typography>
            {!employee && <Box component="details">
              <summary>識別情報</summary>
              <Typography variant="caption">識別番号 {staff.id.slice(-8)}</Typography>
            </Box>}
            {payrollOrigin && <Typography variant="body2">給与管理から開いた職員・表示期間　{start}〜{dateShift(end,-1)}</Typography>}
            {outsideClosingPeriod && <Typography variant="body2">
              現在は元の締め期間外の勤務を確認しています。締める場合は元の期間（{returnPeriod!.start}〜{dateShift(returnPeriod!.end,-1)}）に戻ってください。
            </Typography>}
          </Stack>
        </Box>}
        {staff?.period && !outsideClosingPeriod && <PeriodOverview key={staff.period.pin+staff.period.history.length} staff={staff}
          period={staff.period} start={start} end={end} enabled={data.enabled} operations={operations}
          canConfigure={data.canConfigure} onDay={checkClosingDay} ruleSettingsHref={ruleSettingsHref}/>}
        {staff && <Box sx={{
          display:'grid', minWidth:0, alignItems:'start', gap:2,
          gridTemplateColumns:'minmax(0, 1fr)',
          '@container (min-width: 62rem)':{
            gridTemplateColumns:showDay ? 'minmax(0, 1.5fr) minmax(0, 1fr)' : 'minmax(0, 1fr)',
          },
          '@container (min-width: 88rem)':{
            gridTemplateColumns:(beside ? 'clamp(18rem,22%,32rem) ' : '')+
              (showDay ? 'minmax(0, 1.5fr) minmax(0, 1fr)' : 'minmax(0, 1fr)'),
          },
        }}>
          {beside && <RosterPane rows={rows} selected={selected} onOpen={openStaff}/>}
          <Box ref={picker} tabIndex={-1} sx={{minWidth:0}}>
          <SectionCard>
          <Stack spacing={2}>
            {staff.days.length>0 && <>
              {activeStart<activeEnd && (activeStart!==start || activeEnd!==end) &&
                <AppButton variant="outlined" onClick={()=>movePeriod({start:activeStart,end:activeEnd})}>
                  在籍期間に合わせる
                </AppButton>}
              <DayPickerComponent days={staff.days} start={start} end={end}
                focus={focus} today={today} onDay={chooseDay}
                view={view}
                onView={view=>navigate({view:view==='list'?'list':''})}/>
              {staff.limits.length>0 && <Box component="details" open={staff.limits.some(l=>l.alerts.length>0 || l.reached!=null || l.holdExcess)}>
                <summary>勤務上限・休息の状況{staff.limits.some(l=>l.alerts.length>0) ? '（要確認あり）'
                  : staff.limits.some(l=>l.incomplete) ? '（一部未確認）' : ''}</summary>
                <WorkLimits limits={staff.limits}/>
              </Box>}
            </>}
          </Stack>
          </SectionCard>
          </Box>
          {day && <Box ref={panel} tabIndex={-1} role="region" aria-label={shortDate(day.workDate)+'の内訳'}
            data-day={day.workDate} hidden={!showDay}
            onKeyDown={e=>{
              if (e.key==='Escape' && !e.defaultPrevented && e.currentTarget.contains(e.target as Node)) closeDay();
            }} sx={{minWidth:0,borderTop:1,borderColor:'divider',pt:1,
              '@container (min-width: 62rem)':{borderTop:0,borderLeft:1,borderColor:'divider',pl:2,pt:0}}}>
            <DayDetails key={staff.id+focus+day.pin} day={day} staff={staff} employee={employee}
              returnHref={returnHref} onSource={rememberSource} onClose={closeDay} reviews={reviews}
              canReviewInternal={staff.review && reviews.some(review =>
                review.staffId === staff.id && review.review && review.status === 'approved'
                && jstInput(review.startAt).slice(0,10) <= day.workDate
                && jstInput(Date.parse(review.endAt) - 1).slice(0,10) >= day.workDate)}
              approval={data.manualApproval} enabled={data.enabled} today={today} operations={operations}/>
          </Box>}
        </Box>}
        {!detail && <WorkTable key={filter+group} query={query} data={data} rows={rows} status={workStatus} mode={mode}
          focus={focus} onFilter={setFilter} onOpen={openStaff}
          operations={operations} today={today}/>}
        <InternalList reviews={reviews} operations={operations}/>
        {staff && data.enabled && <BulkConfirmation staff={staff} reviews={reviews} today={today} operations={operations}/>}
      </>}
    </Stack>
  </Stack>;
}

export function WorkExplorer({employee,embedded,DayPickerComponent}:ExplorerProps) {
  const {currentOrg,userId,loading} = useWorkspace();
  if (loading || !currentOrg) return <FormPageSkeleton/>;
  const identity = JSON.stringify(employee ? [userId,currentOrg.id] :
    [userId,currentOrg.id,currentOrg.role,currentOrg.effectivePermissions]);
  const list = <WorkList key={identity} identity={identity} org={currentOrg.id} employee={employee} embedded={embedded}
    DayPickerComponent={DayPickerComponent}/>;
  if (embedded) return list;
  return <PageLayout>
    <InnerPageHeader icon={<EventNoteIcon/>} title={employee?'自分の勤務':'勤怠管理'}/>
    <PageBody maxWidth={false} data-work-scroll>{list}</PageBody>
  </PageLayout>;
}
