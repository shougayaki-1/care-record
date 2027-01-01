'use client';

import { useCallback, useRef, useState, useSyncExternalStore, type ComponentType } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { z } from 'zod';
import EventNoteIcon from '@mui/icons-material/EventNote';
import { Alert, Box, Divider, Stack, Typography } from '@/components/ui/mui';
import {
  AppButton, AppTextField, DataTable, DateTimeField, FormPageSkeleton, InnerPageHeader,
  MonthField, PageBody, PageLayout, SectionCard, SelectField, SwitchField, type DataTableColumn,
} from '@/components/ui';
import { readWork } from '@/app/actions/attendanceWork';
import { useWorkspace } from '@/context/WorkspaceContext';
import { RecoveryLogoutButton } from '@/components/auth/RecoveryLogoutButton';
import { getActionErrorMessage, needsActionRecovery, readActionResult } from '@/utils/actionResult';
import { useRecordQuery } from '@/hooks/useRecordQuery';
import { destinations } from '@/features/attendance/navigation';
import { payrollHref, payrollLocation } from '@/features/attendance/payroll/location';
import { validMonth } from '@/features/attendance/payroll/presentation';
import { workQuery, type InternalReview, type WorkDay, type WorkPage, type WorkQuery, type WorkStaff } from '@/features/attendance/work/contract';
import { dateShift, dayLabel, duration, jstInput, monthOf, monthRange, shortDate, timestamp, todayJst } from '@/features/attendance/work/format';
import { InternalReviewForm } from '@/features/attendance/work/InternalReviewForm';
import { WorkNotice, useWorkOperations, type WorkOperations } from '@/features/attendance/work/WorkOperations';
import { BulkConfirmation, BulkRosterActions, PeriodOverview, summaryOf } from './PeriodOverview';
import { DayDetails } from './DayDetails';
import { WorkLimits } from './WorkLimits';

const row = {xs:'column',sm:'row'} as const;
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

function PeriodPicker({query, compact}:{query:WorkQuery; compact:boolean}) {
  const [start,setStart] = useState(query.start);
  const [last,setLast] = useState(()=>dateShift(query.end,-1));
  const valid = validDate(start) && validDate(last) && start<=last && Date.parse(last)-Date.parse(start)<62*86_400_000;
  function move(range:{start:string;end:string}) {
    navigate({...range,day:'',page:''});
  }
  const month = monthOf(query.start);
  return <Stack spacing={1.5}>
    <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
      <AppButton variant="outlined" onClick={()=>move(monthRange(month,-1))}>前月</AppButton>
      <Box sx={{ width: '10.5rem', maxWidth: '100%' }}>
        <MonthField label="対象月" value={month} onChange={e=>{if (e.target.value) move(monthRange(e.target.value));}}/>
      </Box>
      <AppButton variant="outlined" onClick={()=>move(monthRange(month,1))}>翌月</AppButton>
      <AppButton variant="text" onClick={()=>move(monthRange(monthOf(todayJst())))}>今月</AppButton>
    </Stack>
    <details open={!compact}>
      <summary>期間を指定{compact && (query.start!==monthRange(month).start || query.end!==monthRange(month).end)
        ? '　'+query.start+'〜'+dateShift(query.end,-1) : ''}</summary>
    <Stack direction={row} spacing={1} sx={{maxWidth:680,pt:1}}>
      <DateTimeField kind="date" label="期間開始" value={start} onChange={e=>setStart(e.target.value)}/>
      <DateTimeField kind="date" label="期間終了（当日を含む）" value={last} onChange={e=>setLast(e.target.value)}/>
      <AppButton variant="outlined" sx={{flexShrink:0}} disabled={!valid} onClick={()=>move({start,end:dateShift(last,1)})}>この期間を表示</AppButton>
    </Stack>
    {!valid && <Typography variant="body2" color="error">1〜62日の期間を入力してください。</Typography>}
    <Stack direction="row" useFlexGap flexWrap="wrap">
      <AppButton variant="text" onClick={()=>move(monthRange(month))}>月全体</AppButton>
      <AppButton variant="text" onClick={()=>move({start:query.start,end:dateShift(query.start,7)})}>開始日から7日間</AppButton>
    </Stack>
    </details>
  </Stack>;
}

function WorkTable({data,query,focus,onFilter,operations,today}:{
  data:WorkPage & {reviews:InternalReview[]}; query:WorkQuery; focus:string; onFilter:(name:string)=>void;
  operations:WorkOperations; today:string;
}) {
  const [name,setName] = useState(query.filter);
  const [group,setGroup] = useState(query.group);
  const [attention,setAttention] = useState(false);
  const roster = data.staff.filter(s => !attention || s.days.some(d=>d.status==='held'));
  const dates = data.staff.find(s=>s.days.length)?.days.map(d => d.workDate) ?? [];
  const open = (s:WorkStaff,d='') => navigate({staff:s.id,day:d});
  const nameOf = (s:WorkStaff) => <Stack alignItems="flex-start">
    <AppButton variant="text" onClick={()=>open(s)} sx={{overflowWrap:'anywhere'}}>{s.name}</AppButton>
    <Typography variant="caption">{s.mine?'本人　':''}{s.group}　識別番号 {s.id.slice(-8)}</Typography>
    <Typography variant="caption">{s.manage ? summaryOf(s.days) : '内勤承認のみ'}</Typography>
  </Stack>;
  const cell = (s:WorkStaff,index:number) => {
    const d = s.days[index];
    if (!d) return null;
    const label = dayLabel(d);
    return <AppButton variant={d.status==='held' && d.reason!=='unconfirmed'?'outlined':'text'}
      intent={d.status==='held' ? 'warning' : 'secondary'} sx={{minWidth:94,minHeight:48,whiteSpace:'nowrap'}}
      aria-label={s.name+' '+d.workDate+' '+label} disabled={d.status==='excluded'} onClick={()=>open(s,d.workDate)}>
      <Stack alignItems="center">
        <Typography variant="body2">{label}</Typography>
        {d.workedSeconds!==null && !d.nonwork && <Typography variant="caption">{duration(d.workedSeconds)}</Typography>}
        {Boolean(d.plannedSeconds) && <Typography variant="caption">予定 {duration(d.plannedSeconds)}</Typography>}
      </Stack>
    </AppButton>;
  };
  const columns: DataTableColumn<WorkStaff>[] = [
    {key:'name',header:'職員・勤務状況',render:nameOf},
    ...dates.map((date,i)=>({key:date,header:shortDate(date),render:(s:WorkStaff)=>cell(s,i)})),
  ];
  return <SectionCard>
    <Stack spacing={1.5}>
      <Stack direction={row} spacing={1}>
        <AppTextField label="職員名" value={name} onChange={e=>setName(e.target.value)} slotProps={{htmlInput:{maxLength:100}}}/>
        {data.groups.length>0 && <SelectField label="担当グループ" value={group} onChange={setGroup}
          options={[{value:'',label:'すべて'},...data.groups.map(g=>({value:g.id,label:g.name}))]}/>}
        <AppButton variant="outlined" sx={{flexShrink:0}} onClick={()=>{onFilter(name.trim());navigate({group,page:''});}}>絞り込む</AppButton>
        <AppButton variant="text" sx={{flexShrink:0}} onClick={()=>{setName('');setGroup('');onFilter('');navigate({group:'',page:''});}}>解除</AppButton>
      </Stack>
      <Stack direction={row} spacing={1} sx={{alignItems:{sm:'center'}}}>
        <Typography variant="subtitle1">{data.count}人　{query.start}〜{dateShift(query.end,-1)}</Typography>
        <SwitchField label="表示中の要確認者のみ" checked={attention} onChange={e=>setAttention(e.target.checked)}/>
      </Stack>
      {dates.length>0 && <Box sx={{display:{xs:'block',sm:'none'}}}>
        <SelectField label="一覧の日付" options={dates.map(d=>({value:d,label:shortDate(d)}))}
          value={focus} onChange={day=>navigate({day})}/>
      </Box>}
      {data.enabled && <BulkRosterActions key={[query.start,query.end,query.page,attention].join('/')}
        roster={roster} reviews={data.reviews} today={today} operations={operations} start={query.start} end={query.end}/>}
      <DataTable rows={roster} columns={columns} getRowKey={s=>s.id} minWidth={220+110*dates.length}
        emptyTitle="該当する職員がいません" emptyDescription="期間・職員名・担当範囲を確認してください。"
        sx={{maxHeight:{sm:'68vh'},'& th, & td':{p:1},'& th':{position:'sticky',top:0,zIndex:2,bgcolor:'background.default'},
          '& th:first-of-type, & td:first-of-type':{position:'sticky',left:0,minWidth:206,maxWidth:220,bgcolor:'background.paper',zIndex:1},
          '& th:first-of-type':{zIndex:3}}}
        mobileCardRender={s=><Stack spacing={1}>{nameOf(s)}{cell(s,dates.indexOf(focus))}</Stack>}/>
      {(query.page>0 || data.count>12) && <Stack direction="row" alignItems="center" spacing={1}>
        <AppButton variant="outlined" disabled={query.page===0} onClick={()=>navigate({page:String(query.page-1)})}>前へ</AppButton>
        <Typography>{query.page+1} / {Math.max(1,Math.ceil(data.count/12))}</Typography>
        <AppButton variant="outlined" disabled={(query.page+1)*12>=data.count} onClick={()=>navigate({page:String(query.page+1)})}>次へ</AppButton>
      </Stack>}
    </Stack>
  </SectionCard>;
}

function InternalList({reviews,operations}:{reviews:InternalReview[]; operations:WorkOperations}) {
  if (!reviews.length) return null;
  const waiting = reviews.filter(r=>r.status==='pending').length;
  return <SectionCard>
    <Typography id="work-internal-reviews" tabIndex={-1} variant="h6" component="h2">内勤の承認・差戻し</Typography>
    <Typography variant="body2">承認待ち {waiting}件　承認した勤務はそのまま反映されます。</Typography>
    <Stack divider={<Divider/>} spacing={2} mt={2}>
      {reviews.map(r=><details key={r.pin} open={r.status!=='approved'} data-testid="internal-review">
        <summary>{r.name}（{r.staffId.slice(-8)}）　{timestamp(r.startAt)} 〜 {timestamp(r.endAt)}（{r.hours}時間）
          <Typography component="span" variant="body2">　{r.status==='approved'?'承認済み':r.status==='remanded'?'差戻し':'承認待ち'}</Typography></summary>
        <InternalReviewForm review={r} operations={operations}/>
      </details>)}
    </Stack>
  </SectionCard>;
}

function DayPicker({staff,focus,onDay}:{staff:WorkStaff;focus:string;onDay:(day:string)=>void}) {
  const day = staff.days.find(d=>d.workDate===focus);
  const index = day ? staff.days.indexOf(day) : -1;
  return <Stack spacing={1.5}>
    <Stack direction="row" spacing={1} alignItems="center">
      <AppButton variant="text" disabled={index<1} onClick={()=>onDay(staff.days[index-1].workDate)}>前日</AppButton>
      <SelectField label="勤務日" value={focus} options={staff.days.map(d=>({
        value:d.workDate,label:shortDate(d.workDate)+' '+dayLabel(d),
      }))} onChange={onDay}/>
      <AppButton variant="text" disabled={index>=staff.days.length-1} onClick={()=>onDay(staff.days[index+1].workDate)}>翌日</AppButton>
    </Stack>
    <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
      {staff.days.map(d=><AppButton key={d.workDate} aria-label={'勤務日 '+d.workDate+' '+dayLabel(d)}
        aria-pressed={d.workDate===focus} data-work-date={d.workDate} disabled={d.status==='excluded'}
        variant="text" intent="secondary" onClick={()=>onDay(d.workDate)}
        sx={{minWidth:46,minHeight:44,px:0.75}}>
        <Stack><Typography variant="caption">{d.workDate.slice(5).replace('-','/')}</Typography>
          <Typography variant="caption">{dayLabel(d)}</Typography></Stack>
      </AppButton>)}
    </Stack>
  </Stack>;
}

function useAttendanceList(org:string,query:WorkQuery,valid:boolean) {
  const {start,end,selected,employee,filter,group,page} = query;
  const load = useCallback(()=>readActionResult(readWork(org,{start,end,selected,employee,filter,group,page})),
    [org,start,end,selected,employee,filter,group,page]);
  return useRecordQuery({organizationId:valid?org:undefined,queryKey:JSON.stringify(query),load,empty:null,onError:noOp});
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

function WorkList({org,employee,embedded,DayPickerComponent}:ExplorerProps & {org:string}) {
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
  const payrollMonth = params.get('payrollMonth');
  const query = {start,end,selected,employee,filter,group,page};
  const operations = useWorkOperations(org);
  const valid = workQuery.safeParse(query).success;
  // The date chosen within an already loaded period changes only the detail view.
  const {data,loading,error,refresh} = useAttendanceList(org,query,valid);
  const detail = Boolean(selected || employee);
  const staff = employee ? data?.staff.find(person=>person.mine) : data?.staff.find(person=>person.id===selected);
  const visible = (d:string) => start<=d && d<end;
  const todayAvailable = !staff || staff.days.some(d=>d.workDate===today && d.status!=='excluded');
  const focus = date && visible(date) ? date : visible(today) && todayAvailable ? today :
    staff?.days.find(d=>d.workedSeconds)?.workDate ?? staff?.days.find(d=>d.status!=='excluded')?.workDate ?? start;
  const day = staff?.days.find(d=>d.workDate===focus);
  const picker = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [closedDay,setClosedDay] = useState('');
  const panelKey = staff ? staff.id + '/' + focus : '';
  const showDay = Boolean(day && closedDay!==panelKey);
  function chooseDay(value:string) {
    setClosedDay('');
    navigate({day:value});
    requestAnimationFrame(() => {
      const details = panel.current;
      if (!details || details.dataset.day!==value) return;
      if (picker.current && details.getBoundingClientRect().top > picker.current.getBoundingClientRect().bottom) {
        details.focus({preventScroll:true});
        details.scrollIntoView?.({block:'start'});
      }
    });
  }
  function closeDay() {
    setClosedDay(panelKey);
    const target = picker.current?.querySelector<HTMLElement>('[data-work-date][aria-pressed="true"]:not(:disabled)');
    (target ?? picker.current)?.focus();
  }
  return <Stack spacing={1.5} sx={{minWidth:0,overflowWrap:'anywhere','& summary':{cursor:'pointer',py:1},
    '& input':{minWidth:0},'& .MuiFormControl-root':{minWidth:0}}}>
    <SectionCard>
      <PeriodPicker key={start+end} query={query} compact={Boolean(embedded) && path!==destinations.personal}/>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
        {selected && !employee && <AppButton variant="text" onClick={()=>navigate({staff:'',day:'',payrollMonth:'',payrollStaff:'',payrollPage:'',payrollPeriod:'',payrollRow:'',payrollStatement:'',payrollDay:''})}>職員一覧へ戻る</AppButton>}
        {selected && !employee && validMonth(payrollMonth ?? undefined) &&
          <AppButton variant="text" href={payrollHref(payrollLocation(params))}>給与管理へ戻る</AppButton>}
        <AppButton variant="text" disabled={loading || operations.busy} onClick={()=>void refresh()}>最新の勤務を読み込む</AppButton>
      </Stack>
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
          gridTemplateColumns:showDay ? {xs:'minmax(0, 1fr)',lg:'minmax(0, 1.6fr) minmax(0, 1fr)'} : 'minmax(0, 1fr)',
        }}>
          <Box ref={picker} tabIndex={-1} sx={{minWidth:0}}>
          <SectionCard>
          <Stack spacing={2}>
            <Typography variant="h6" component="h1">{staff.name}　{staff.group}</Typography>
            {!employee && <Typography variant="caption">識別番号 {staff.id.slice(-8)}</Typography>}
            {staff.days.length>0 && <>
              {!DayPickerComponent && <Typography>{summaryOf(staff.days)}</Typography>}
              <WorkLimits limits={staff.limits}/>
              {((staff.from && start<staff.from) || (staff.until && end>staff.until)) &&
                <AppButton variant="outlined" onClick={()=>navigate({
                  start:staff.from && start<staff.from ? staff.from : start,
                  end:staff.until && end>staff.until ? staff.until : end,day:'',
                })}>在籍期間に合わせる</AppButton>}
              {DayPickerComponent ? <DayPickerComponent days={staff.days} start={start} end={end}
                focus={focus} today={today} onDay={chooseDay}
                view={params.get('view')==='list' ? 'list':'calendar'}
                onView={view=>navigate({view:view==='list'?'list':''})}/>
                : <DayPicker staff={staff} focus={focus} onDay={chooseDay}/>}
            </>}
          </Stack>
          </SectionCard>
          </Box>
          {day && <Box ref={panel} tabIndex={-1} role="region" aria-label={shortDate(day.workDate)+'の内訳'}
            data-day={day.workDate} hidden={!showDay} sx={{minWidth:0,borderTop:{xs:1,lg:0},borderLeft:{lg:1},
              borderColor:{xs:'divider',lg:'divider'},pl:{lg:2},pt:{xs:1,lg:0}}}>
            <DayDetails key={staff.id+focus+day.pin} day={day} staff={staff} employee={employee}
              onClose={closeDay}
              canReviewInternal={staff.review && data.reviews.some(review =>
                review.staffId === staff.id && review.review && review.status === 'approved'
                && jstInput(review.startAt).slice(0,10) <= day.workDate
                && jstInput(Date.parse(review.endAt) - 1).slice(0,10) >= day.workDate)}
              approval={data.manualApproval} enabled={data.enabled} today={today} operations={operations}/>
          </Box>}
        </Box>}
        {!detail && <WorkTable key={filter+group} query={query} data={data} focus={focus} onFilter={setFilter}
          operations={operations} today={today}/>}
        <InternalList reviews={data.reviews} operations={operations}/>
        {staff && data.enabled && <BulkConfirmation staff={staff} reviews={data.reviews} today={today} operations={operations}/>}
        {staff?.period && <PeriodOverview key={staff.period.pin+staff.period.history.length} staff={staff}
          period={staff.period} start={start} end={end} enabled={data.enabled} operations={operations}
          canConfigure={data.canConfigure} onDay={day=>visible(day)?chooseDay(day):navigate({...monthRange(monthOf(day)),day})}/>}
      </>}
  </Stack>;
}

export function WorkExplorer({employee,embedded,DayPickerComponent}:ExplorerProps) {
  const {currentOrg,loading} = useWorkspace();
  if (loading || !currentOrg) return <FormPageSkeleton/>;
  const list = <WorkList key={currentOrg.id} org={currentOrg.id} employee={employee} embedded={embedded}
    DayPickerComponent={DayPickerComponent}/>;
  if (embedded) return list;
  return <PageLayout>
    <InnerPageHeader icon={<EventNoteIcon/>} title={employee?'自分の勤務':'職員の勤務実績'}/>
    <PageBody maxWidth={false}>{list}</PageBody>
  </PageLayout>;
}
