'use client';

import { useCallback, useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { z } from 'zod';
import EventNoteIcon from '@mui/icons-material/EventNote';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import RefreshIcon from '@mui/icons-material/Refresh';
import { Alert, Box, Divider, IconButton, Stack, Tooltip, Typography } from '@/components/ui/mui';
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
import { attendanceNavigation, destinations } from '@/features/attendance/navigation';
import { payrollHref, payrollLocation } from '@/features/attendance/payroll/location';
import { validMonth } from '@/features/attendance/payroll/presentation';
import { workQuery, type InternalReview, type WorkDay, type WorkPage, type WorkQuery, type WorkStaff } from '@/features/attendance/work/contract';
import { dateShift, dayLabel, duration, hasPendingApproval, jstInput, monthOf, monthRange, shortDate, timestamp, todayJst } from '@/features/attendance/work/format';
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

function PeriodPicker({query,compact,children}:{query:WorkQuery;compact:boolean;children?:ReactNode}) {
  // Reset only the draft on period changes, keeping the active control mounted.
  const current = {period:query.start+'/'+query.end,start:query.start,last:dateShift(query.end,-1)};
  const [draft,setDraft] = useState(current);
  if (draft.period!==current.period) setDraft(current);
  const {start,last} = draft;
  const valid = validDate(start) && validDate(last) && start<=last && Date.parse(last)-Date.parse(start)<62*86_400_000;
  function move(range:{start:string;end:string}) {
    if (range.start===query.start && range.end===query.end) setDraft(current);
    navigate({...range,day:'',page:''});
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
  return <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" columnGap={1} rowGap={compact?0.5:'0.75rem'}
    sx={{'@container (max-width: 19rem)':{rowGap:'0.75rem'}}}>
    <Tooltip title="前月"><IconButton aria-label="前月" onClick={()=>move(monthRange(month,-1))}><ChevronLeftIcon /></IconButton></Tooltip>
    <Box sx={{width:'min(100%, 11.75rem)'}}>
      <MonthField label="対象月" value={month} onChange={e=>{if (validMonth(e.target.value)) move(monthRange(e.target.value));}}/>
    </Box>
    <Tooltip title="翌月"><IconButton aria-label="翌月" onClick={()=>move(monthRange(month,1))}><ChevronRightIcon /></IconButton></Tooltip>
    <AppButton variant="text" onClick={()=>move(monthRange(monthOf(todayJst())))}>今月</AppButton>
    {compact ? <Box component="details" sx={{'& > summary':{display:'list-item',lineHeight:1.75}}}>
      <summary>期間を指定{query.start!==monthRange(month).start || query.end!==monthRange(month).end
        ? '　'+query.start+'〜'+dateShift(query.end,-1) : ''}</summary>
      <Stack direction="row" useFlexGap flexWrap="wrap" alignItems="center" spacing="0.75rem" pt={1}>{range}</Stack>
    </Box> : range}
    {children}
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

// attendance_day_input gives these holds priority over pending. The roster
// omits sources, so keep these days discoverable without counting approvals.
const sourceCheckReasons = new Set(['correction_changed','source_conflict','claim_conflict','interrupted_break']);

function rosterRow(staff:WorkStaff,reviews:InternalReview[]) {
  const active = staff.days.filter(d=>d.status!=='excluded');
  const confirmed = active.filter(d=>d.status==='ready' && d.workedSeconds!==null);
  const seconds = confirmed.reduce((sum,d)=>sum+(d.workedSeconds ?? 0),0);
  const held = active.filter(d=>d.status==='held').length;
  const awaiting = active.filter(hasPendingApproval).length;
  const checkSources = active.some(d=>d.status==='held' && !d.sources.length && !d.pending.length &&
    sourceCheckReasons.has(d.reason ?? ''));
  const internal = reviews.filter(r=>r.staffId===staff.id && r.status==='pending').length;
  const pending = awaiting>0 || internal>0;
  const ready = !pending && active.length>0 && confirmed.length===active.length;
  return {
    staff, held, awaiting, checkSources, internal, pending, ready,
    total: !staff.manage ? '内勤承認のみ' : !active.length ? '対象外' : !confirmed.length ? '確認済みなし'
      : duration(seconds)+(ready?'':'（一部）'),
  };
}
type RosterRow = ReturnType<typeof rosterRow>;

function rosterRows(data:WorkPage & {reviews:InternalReview[]},status:WorkStatus) {
  return data.staff.map(s=>rosterRow(s,data.reviews))
    .filter(r=>status==='attention' ? r.held || r.pending :
      status==='pending' ? r.pending || r.checkSources : !status || r.ready);
}

// A wide roster is only retained after opening someone from the authorized
// list. Direct links from payroll or originals never cause a wider read.
function RosterPane({rows,selected,onOpen}:{rows:RosterRow[];selected:string;onOpen:(id:string,day:string)=>void}) {
  return <Stack component="nav" aria-label="表示中の職員" divider={<Divider/>} sx={{display:'none',minWidth:0,pr:2,borderRight:1,borderColor:'divider',
    '@container (min-width: 88rem)':{display:'flex'}}}>
    {rows.map(({staff,total,held,awaiting,checkSources,internal})=><AppButton variant="text" key={staff.id}
      data-work-staff={staff.id} aria-current={selected===staff.id ? 'true':undefined}
      sx={{flexDirection:'column',alignItems:'flex-start',textAlign:'left',py:1,
        '&[aria-current]':{bgcolor:'action.selected',borderLeft:3,borderRadius:0,borderColor:'primary.main'}}}
      onClick={()=>{if (selected!==staff.id) onOpen(staff.id,'');}}>
      <span>{staff.name}{rows.some(r => r.staff.id !== staff.id && r.staff.name === staff.name) && '（' + staff.id.slice(-8) + '）'}</span>
      <Typography component="span" variant="body2" color="text.primary">
        {total}{held>0 && '　要確認 '+held+'日'}{awaiting>0 && '　承認待ち '+awaiting+'日'}
        {checkSources && '　原本確認'}{internal>0 && '　内勤承認待ち '+internal+'件'}
      </Typography>
    </AppButton>)}
  </Stack>;
}

function WorkTable({data,rows,query,focus,status,onFilter,onOpen,operations,today}:{
  data:WorkPage & {reviews:InternalReview[]}; rows:RosterRow[]; query:WorkQuery; focus:string;
  status:WorkStatus; onFilter:(name:string)=>void; onOpen:(id:string,day:string)=>void;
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
  const state = ({ready,held,awaiting,checkSources,internal}:RosterRow) => <Stack>
    {ready ? '確認済み' : held ? '要確認 '+held+'日' : !internal && '—'}
    {awaiting>0 && <Typography variant="body2">うち承認待ち {awaiting}日</Typography>}
    {checkSources && <Typography variant="body2">原本の承認状況は日別で確認</Typography>}
    {internal>0 && <Typography variant="body2">内勤原本の承認待ち {internal}件</Typography>}
  </Stack>;
  const cell = ({staff:s}:RosterRow) => {
    const d = s.days.find(d=>d.workDate===focus);
    if (!d || d.status==='excluded') return '—';
    const label = dayLabel(d);
    return <AppButton variant="text" sx={{px:0}} aria-label={s.name+' '+d.workDate+' '+label}
      onClick={()=>onOpen(s.id,d.workDate)}>
      {label}{d.workedSeconds!==null && !d.nonwork && (d.status==='held'?'　反映済み ':'　実働 ')+duration(d.workedSeconds)}
      {Boolean(d.plannedSeconds) && '　予定 '+duration(d.plannedSeconds)}
    </AppButton>;
  };
  const columns: DataTableColumn<RosterRow>[] = [
    {key:'name',header:'職員',render:nameOf},
    {key:'total',header:'確認済み実働',render:r=>r.total},
    {key:'status',header:'状態',render:state},
    ...(dates.length ? [{key:'day',header:shortDate(focus),render:cell}] : []),
  ];
  return <SectionCard sx={{pt:1}}>
    <Stack spacing={1.5}>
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
          options={[{value:'',label:'すべて'},{value:'attention',label:'要確認'},{value:'pending',label:'承認待ち・原本確認'},
            {value:'ready',label:'確認済み'}]}/>
        {dates.length>0 && <SelectField label="一覧の日付" options={dates.map(d=>({value:d,label:shortDate(d)}))}
          value={focus} onChange={day=>navigate({day})}/>}
      </Box>
      <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" columnGap={2}>
        <Typography id="work-roster" tabIndex={-1} component="h1" variant="h6">職員別の勤務実績</Typography>
        <Typography variant="body2" role="status">
          {query.start}〜{dateShift(query.end,-1)}　全{data.count}人{rows.length!==data.count && '中 '+rows.length+'人を表示'}
        </Typography>
      </Stack>
      <DataTable rows={rows} columns={columns} getRowKey={r=>r.staff.id} minWidth={520}
        emptyTitle="該当する職員がいません" emptyDescription="期間・職員名・担当範囲・表示中の状態を確認してください。"
        mobileCardRender={r=><Stack alignItems="flex-start" spacing={0.5}>
          {nameOf(r)}
          <Typography variant="body2">{r.staff.manage && '確認済み実働　'}{r.total}</Typography>
          {state(r)}
          {r.staff.days.length>0 && <Box>{shortDate(focus)}　{cell(r)}</Box>}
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
  const invalidTarget = !employee && (
    (params.has('staff') && (!selected || params.getAll('staff').length!==1))
    || (params.has('payrollRow') && (!selected || payroll.row?.split('/')[0]!==selected))
  );
  const query = {start,end,selected,employee,filter,group,page};
  const operations = useWorkOperations(org);
  const valid = !invalidTarget && workQuery.safeParse(query).success;
  const detail = Boolean(selected || employee);
  const view = params.get('view')==='list' ? 'list':'calendar';
  const positionKey = (day:string|null) => JSON.stringify([identity,employee ? access.staffId : access,path,selected,start,end,group,page,workStatus,view,day]);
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
  const rows = roster.data ? rosterRows(roster.data,workStatus) : [];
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
  const picker = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [closedDay,setClosedDay] = useState('');
  const panelKey = staff ? staff.id + '/' + focus : '';
  const showDay = Boolean(day && closedDay!==panelKey);
  const sourceParams = new URLSearchParams(params);
  sourceParams.set('start',start);
  sourceParams.set('end',end);
  const returnHref = path+'?'+sourceParams;
  const staffLink = !employee && staff && access.owner ? staffAttendanceHref(focus,returnHref) : null;
  const position = useRef<ListPosition|null>(null);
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
    navigate({staff:id,day:day || date,view:selected && view==='list' ? 'list':''});
  }
  useLayoutEffect(()=>{fromOriginal.delete(captureWorkspaceSession());},[]);
  useLayoutEffect(()=>{
    if (loading && valid) return;
    const returned = sourceFocus.current?.key===returnKey ? sourceFocus.current : null;
    sourceFocus.current = null;
    if (!data) return;
    if (detail) {
      if (!staff || previous.current===staff.id) return;
      previous.current = staff.id;
      // A deep link from a source or salary line targets the day itself.
      if (returned) position.current = returned.position;
      else if (position.current) position.current = {...position.current,id:staff.id};
      const original = returned && panel.current?.querySelector<HTMLElement>('[data-work-source="'+returned.sourceId+'"]');
      const target = original || (date && showDay ? panel.current?.querySelector('h2') :
        employee ? null : picker.current?.querySelector('h1'));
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
    navigate({day:value});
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
    navigate({staff:'',day:visible(date)?date:'',view:'',payrollMonth:'',payrollStaff:'',payrollPage:'',payrollPeriod:'',
      payrollStatus:'',payrollRow:'',payrollStatement:'',payrollDay:''});
  }
  const compactPersonal = Boolean(employee && embedded);
  const reload = <Tooltip title="勤務実績を更新"><span>
    <IconButton aria-label="勤務実績を更新" disabled={loading || operations.busy} onClick={()=>{
      void refresh();
      if (beside) void roster.refresh();
    }}><RefreshIcon /></IconButton>
  </span></Tooltip>;
  const reviewLink = reviews.length>0 && <AppButton variant="text" onClick={()=>document.getElementById('work-internal-reviews')?.focus()}>
    {employee?'内勤申請を確認':'内勤承認を確認'}
  </AppButton>;
  return <Stack spacing={compactPersonal?0.5:1.5} sx={{minWidth:0,containerType:'inline-size',maxWidth:detail?'176rem':'87rem',overflowWrap:'anywhere',
    '& summary':{cursor:'pointer',py:1,minHeight:44},
    '& input':{minWidth:0},'& .MuiFormControl-root':{minWidth:0}}}>
    <SectionCard sx={{pb:0}}>
      <PeriodPicker query={query} compact>
        {compactPersonal && reload}
        {compactPersonal && reviewLink}
      </PeriodPicker>
      {!compactPersonal && <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
        {(selected || invalidTarget) && <AppButton variant="text" onClick={backToRoster}>職員一覧へ戻る</AppButton>}
        {fromPayroll && selected && !invalidTarget && attendanceNavigation(access).paths.has(destinations.payroll) &&
          <AppButton variant="text" LinkComponent={Link} href={payrollHref(payroll)}>給与管理へ戻る</AppButton>}
        {staffLink && <AppButton variant="text" LinkComponent={Link} href={staffLink}>所属・在籍期間を確認</AppButton>}
        {reviewLink}
        {staff?.period && <AppButton variant="text" onClick={()=>document.getElementById('work-period')?.focus()}>締めを確認</AppButton>}
        {reload}
      </Stack>}
    </SectionCard>
    {!valid ? <Alert severity="warning">期間または条件を確認してください。</Alert> : error ?
      <Alert severity="error" action={needsActionRecovery(error) ? <RecoveryLogoutButton/> :
        <AppButton variant="text" onClick={()=>void refresh()}>再試行</AppButton>}>{getActionErrorMessage(error)}</Alert> :
      !data ? <FormPageSkeleton/> : <>
        {!data.enabled && <Alert severity="info">勤怠・給与は停止中です。原本の承認と既存履歴の参照はできます。</Alert>}
        <WorkNotice operations={operations}/>
        {detail && !staff && <Alert severity="info">対象の職員が見つかりません。</Alert>}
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
            <Typography tabIndex={-1} variant="h6" component="h1">{staff.name}　{staff.group}</Typography>
            {!employee && <Box component="details">
              <summary>識別情報</summary>
              <Typography variant="caption">識別番号 {staff.id.slice(-8)}</Typography>
            </Box>}
            {staff.days.length>0 && <>
              <WorkLimits limits={staff.limits}/>
              {activeStart<activeEnd && (activeStart!==start || activeEnd!==end) &&
                <AppButton variant="outlined" onClick={()=>navigate({start:activeStart,end:activeEnd,day:''})}>
                  在籍期間に合わせる
                </AppButton>}
              <DayPickerComponent days={staff.days} start={start} end={end}
                focus={focus} today={today} onDay={chooseDay}
                view={view}
                onView={view=>navigate({view:view==='list'?'list':''})}/>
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
        {!detail && <WorkTable key={filter+group} query={query} data={data} rows={rows} status={workStatus}
          focus={focus} onFilter={setFilter} onOpen={openStaff}
          operations={operations} today={today}/>}
        <InternalList reviews={reviews} operations={operations}/>
        {staff && data.enabled && <BulkConfirmation staff={staff} reviews={reviews} today={today} operations={operations}/>}
        {staff?.period && <PeriodOverview key={staff.period.pin+staff.period.history.length} staff={staff}
          period={staff.period} start={start} end={end} enabled={data.enabled} operations={operations}
          canConfigure={data.canConfigure} onDay={day=>visible(day)?chooseDay(day):navigate({...monthRange(monthOf(day)),day})}/>}
      </>}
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
