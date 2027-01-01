-- #294. A saved schedule is evidence of planned work only. Store no client,
-- note, title, location, service, co-worker name or external calendar data.
-- The final version is captured after an atomic replacement of all segments.
create table private.attendance_shift_changes (
  change_id bigint generated always as identity primary key,
  tx bigint not null,
  shift_id uuid not null,
  before_state jsonb,
  actor_id uuid,
  captured_at timestamptz not null default clock_timestamp(),
  queued boolean not null default false
);
create index attendance_shift_change_tx on private.attendance_shift_changes(tx,shift_id,change_id);
create table private.attendance_shift_versions (
  change_id bigint primary key references private.attendance_shift_changes(change_id),
  after_state jsonb,
  staff_ids uuid[] not null,
  work_days datemultirange not null,
  finalized_at timestamptz not null default clock_timestamp()
);
create index attendance_shift_version_staff on private.attendance_shift_versions using gin(staff_ids);
create index attendance_shift_version_days on private.attendance_shift_versions using gist(work_days);
alter table private.attendance_shift_changes enable row level security;
alter table private.attendance_shift_changes force row level security;
alter table private.attendance_shift_versions enable row level security;
alter table private.attendance_shift_versions force row level security;
revoke all on private.attendance_shift_changes,private.attendance_shift_versions
 from public,anon,authenticated,service_role,mcp_import;
revoke all on sequence private.attendance_shift_changes_change_id_seq
 from public,anon,authenticated,service_role,mcp_import;

create trigger attendance_shift_versions_immutable
 before update or delete or truncate on private.attendance_shift_versions for each statement
 execute function private.attendance_v2_privilege_immutable();
create trigger attendance_shift_changes_immutable
 before delete or truncate or update of change_id,tx,shift_id,before_state,actor_id,captured_at
 on private.attendance_shift_changes for each statement
 execute function private.attendance_v2_privilege_immutable();
create trigger attendance_shift_changes_enqueue_once
 before update of queued on private.attendance_shift_changes for each row when (old.queued or not new.queued)
 execute function private.attendance_v2_privilege_immutable();

-- Include unpublished and cancelled state for before/after comparisons, but
-- only a published, non-deleted assignment is an active plan. Whole-shift
-- staff links are a mirror and must not override segment assignments.
create function private.attendance_shift_state(p_shift uuid)
returns jsonb language sql volatile security invoker set search_path='' set timezone='UTC' as $$
 select jsonb_build_object('organizationId',s.organization_id,'status',s.status,
  'deleted',s.deleted_at is not null,
  'assignments',coalesce((
   select jsonb_agg(jsonb_build_object('staffId',a.staff_id,'startAt',a.starts,'endAt',a.ends)
      order by a.staff_id,a.starts,a.ends)
   from (
     select l.staff_id,s.start_at as starts,s.end_at as ends from public.shift_staffs l
      where l.shift_id=s.id and not exists(select from public.shift_segments g where g.shift_id=s.id)
     union
     select l.staff_id,g.start_at,g.end_at from public.shift_segments g
       join public.shift_segment_staffs l on l.segment_id=g.id where g.shift_id=s.id
   ) a join public.staffs p on p.id=a.staff_id and p.organization_id=s.organization_id
   where isfinite(a.starts) and isfinite(a.ends) and a.starts<a.ends
  ),'[]'::jsonb))
 from public.shifts s where s.id=p_shift
$$;

-- The first state stays fixed across a replacement, including a create
-- followed by staff assignment or multiple explicit constraint flushes.
create function private.attendance_shift_before(p_tx bigint,p_shift uuid)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select c.before_state from private.attendance_shift_changes c
 where c.tx=p_tx and c.shift_id=p_shift order by c.change_id limit 1
$$;

create function private.attendance_track_shift()
returns trigger language plpgsql volatile security definer set search_path='' as $$
declare
 from_shift uuid; to_shift uuid; sid uuid; current_tx bigint:=txid_current();
begin
 if tg_table_name='shifts' then
   if tg_op<>'INSERT' then from_shift:=old.id; end if;
   if tg_op<>'DELETE' then to_shift:=new.id; end if;
 elsif tg_table_name='shift_segment_staffs' then
   if tg_op<>'INSERT' then select shift_id into from_shift from public.shift_segments where id=old.segment_id; end if;
   if tg_op<>'DELETE' then select shift_id into to_shift from public.shift_segments where id=new.segment_id; end if;
 else
   if tg_op<>'INSERT' then from_shift:=old.shift_id; end if;
   if tg_op<>'DELETE' then to_shift:=new.shift_id; end if;
 end if;
 for sid in select distinct id from unnest(array[from_shift,to_shift]) id where id is not null order by id loop
   if tg_when='BEFORE' then
     if not exists(select from private.attendance_shift_changes c
        where c.tx=current_tx and c.shift_id=sid
          and not exists(select from private.attendance_shift_versions v where v.change_id=c.change_id)) then
       -- Serialize concurrent changes of separate children of the same plan.
       if tg_table_name<>'shifts' then
         perform 1 from public.shifts where id=sid for no key update;
       end if;
       insert into private.attendance_shift_changes(tx,shift_id,before_state,actor_id)
         values(current_tx,sid,private.attendance_shift_state(sid),auth.uid());
     end if;
   else
     update private.attendance_shift_changes set queued=true
      where tx=current_tx and shift_id=sid and not queued;
   end if;
 end loop;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;

create function private.attendance_finish_shift()
returns trigger language plpgsql volatile security definer set search_path='' as $$
declare
 final_state jsonb:=private.attendance_shift_state(new.shift_id);
 ids uuid[]:='{}'::uuid[];
 days datemultirange:='{}'::datemultirange;
begin
 if new.before_state is distinct from final_state then
   select coalesce(array_agg(distinct (a->>'staffId')::uuid),'{}'::uuid[]),
     coalesce(range_agg(daterange(((a->>'startAt')::timestamptz at time zone 'Asia/Tokyo')::date,
       (((a->>'endAt')::timestamptz - interval '1 microsecond') at time zone 'Asia/Tokyo')::date+1,'[)')),
       '{}'::datemultirange)
    into ids,days from jsonb_array_elements(coalesce(new.before_state->'assignments','[]'::jsonb)
      ||coalesce(final_state->'assignments','[]'::jsonb)) a;
 end if;
 insert into private.attendance_shift_versions(change_id,after_state,staff_ids,work_days)
   values(new.change_id,final_state,ids,days);
 return null;
end $$;

revoke all on function private.attendance_shift_state(uuid),
 private.attendance_shift_before(bigint,uuid),private.attendance_track_shift(),private.attendance_finish_shift()
 from public,anon,authenticated,service_role,mcp_import;

-- Stage on BEFORE, enqueue on AFTER so SET CONSTRAINTS IMMEDIATE also
-- observes the changed row. Ignore nested rebuilds of the redundant mirror.
create constraint trigger attendance_shift_committed
 after update of queued on private.attendance_shift_changes deferrable initially deferred
 for each row when (new.queued and not old.queued) execute function private.attendance_finish_shift();
create trigger attendance_shift_capture before insert or delete or update of organization_id,start_at,end_at,status,deleted_at
 on public.shifts for each row execute function private.attendance_track_shift();
create trigger attendance_shift_enqueue after insert or delete or update of organization_id,start_at,end_at,status,deleted_at
 on public.shifts for each row execute function private.attendance_track_shift();
create trigger attendance_shift_capture before insert or delete or update of shift_id,staff_id
 on public.shift_staffs for each row when (pg_trigger_depth()=0) execute function private.attendance_track_shift();
create trigger attendance_shift_enqueue after insert or delete or update of shift_id,staff_id
 on public.shift_staffs for each row when (pg_trigger_depth()=0) execute function private.attendance_track_shift();
create trigger attendance_shift_capture before insert or delete or update of shift_id,start_at,end_at
 on public.shift_segments for each row execute function private.attendance_track_shift();
create trigger attendance_shift_enqueue after insert or delete or update of shift_id,start_at,end_at
 on public.shift_segments for each row execute function private.attendance_track_shift();
create trigger attendance_shift_capture before insert or delete or update of segment_id,staff_id
 on public.shift_segment_staffs for each row execute function private.attendance_track_shift();
create trigger attendance_shift_enqueue after insert or delete or update of segment_id,staff_id
 on public.shift_segment_staffs for each row execute function private.attendance_track_shift();

-- Never count an unpublished or cancelled assignment towards planned time.
create function private.attendance_planned_as(p_org uuid,p_staff uuid,p_day date,p_status text)
returns int4multirange language sql stable security invoker set search_path='' as $$
 with bounds as (select p_day::timestamp at time zone 'Asia/Tokyo' lo,(p_day+1)::timestamp at time zone 'Asia/Tokyo' hi),
 active as (
   select s.id,s.start_at,s.end_at from public.shifts s cross join bounds b
   where s.organization_id=p_org and s.deleted_at is null and s.status=p_status
     and s.start_at<b.hi and s.end_at>b.lo
 ), ranges as (
   select a.start_at,a.end_at from active a
   where exists(select from public.shift_staffs st where st.shift_id=a.id and st.staff_id=p_staff)
     and not exists(select from public.shift_segments seg where seg.shift_id=a.id)
   union all
   select seg.start_at,seg.end_at from active a join public.shift_segments seg on seg.shift_id=a.id
   where exists(select from public.shift_segment_staffs st where st.segment_id=seg.id and st.staff_id=p_staff)
 )
 select coalesce(range_agg(int4range(extract(epoch from greatest(s.start_at,b.lo)-b.lo)::int,
  extract(epoch from least(s.end_at,b.hi)-b.lo)::int,'[)')),'{}'::int4multirange)
 from ranges s cross join bounds b where s.start_at<b.hi and s.end_at>b.lo and s.end_at>s.start_at
$$;

create or replace function private.attendance_planned(p_org uuid,p_staff uuid,p_day date)
returns int4multirange language sql stable security invoker set search_path='' as $$
 select private.attendance_planned_as(p_org,p_staff,p_day,'published')
$$;

-- Only half-open JST intervals for the selected member survive projection.
-- Compare the union, not identifiers regenerated when replacing segments.
create function private.attendance_shift_slices(p_state jsonb,p_org uuid,p_staff uuid,p_day date)
returns jsonb language sql stable security invoker set search_path='' as $$
 with bounds as (
   select p_day::timestamp at time zone 'Asia/Tokyo' lo,(p_day+1)::timestamp at time zone 'Asia/Tokyo' hi
 ), spans as (
   select (a->>'startAt')::timestamptz starts,(a->>'endAt')::timestamptz ends
   from jsonb_array_elements(p_state->'assignments') a
   where p_state->>'organizationId'=p_org::text and p_state->>'status'='published'
     and p_state->>'deleted'='false' and a->>'staffId'=p_staff::text
 ), slices as (
   select range_agg(int4range(extract(epoch from greatest(s.starts,b.lo)-b.lo)::int,
     extract(epoch from least(s.ends,b.hi)-b.lo)::int,'[)')) spans
   from spans s cross join bounds b where s.starts<b.hi and s.ends>b.lo
 )
 select coalesce(jsonb_agg(jsonb_build_array(lower(r),upper(r)) order by lower(r)),'[]')
 from slices x cross join lateral unnest(x.spans) r
$$;

-- Only the detailed daily card, inside read_attendance_work, can call this.
-- No raw snapshot, source ID, other assignment, actor or cancellation reason
-- is returned, including when a shift was transferred to another employee.
create function private.attendance_shift_history(p_org uuid,p_staff uuid,p_day date,p_employee boolean,p_scope jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 history jsonb; confirmed jsonb:='[]'::jsonb; cancelled jsonb;
begin
 if private.attendance_can(p_org,p_staff,case when p_employee then 'own' else 'attendance' end) is not true
   or (p_employee and private.attendance_payee(p_org,p_staff,p_day,p_day+1) is distinct from auth.uid())
   then return '{}'::jsonb; end if;

 with matches as materialized (
   select v.change_id,v.finalized_at,
    private.attendance_shift_slices(c.before_state,p_org,p_staff,p_day) prior,
    private.attendance_shift_slices(v.after_state,p_org,p_staff,p_day) result,
    c.before_state->>'status'='cancelled' or c.before_state->>'deleted'='true' was_cancelled,
    v.after_state is null or v.after_state->>'status'='cancelled' or v.after_state->>'deleted'='true' cancelled_now
   from private.attendance_shift_versions v join private.attendance_shift_changes c using(change_id)
   where v.staff_ids @> array[p_staff] and v.work_days @> p_day
 )
 select coalesce(jsonb_agg(jsonb_build_object('at',m.finalized_at,
    'sameDay',(m.finalized_at at time zone 'Asia/Tokyo')::date=p_day,
    'event',case when m.result='[]' then case when m.cancelled_now then 'cancelled' else 'removed' end
      when m.prior<>'[]' then 'changed' when m.was_cancelled then 'restored' else 'assigned' end,
    'before',m.prior,'after',m.result) order by m.finalized_at desc,m.change_id desc),'[]')
 into history from matches m where m.prior<>m.result;
 -- A cancelled shift may predate the ledger. Do not invent a previous
 -- version or a cancellation timestamp for such a row.
 select coalesce(jsonb_agg(jsonb_build_array(lower(r),upper(r)) order by lower(r)),'[]')
 into cancelled from unnest(private.attendance_planned_as(p_org,p_staff,p_day,'cancelled')) r;

 -- Confirmed historical versions were signed against a specific employer,
 -- person and assignment. Never infer these from a roster name or login.
 if p_scope->>'assignmentVersion' is not null then
   select coalesce(jsonb_agg(jsonb_build_object('version',v.version,'at',v.confirmed_at,
      'kind',p.source_snapshot->>'kind',
      'intervals',coalesce((select jsonb_agg(jsonb_build_array(i->'startSecond',i->'endSecond') order by ord)
         from jsonb_array_elements(private.attendance_v2_schedule_projection(p.source_snapshot)->'intervals')
           with ordinality x(i,ord)),'[]'::jsonb)) order by v.version desc),'[]')
    into confirmed
    from private.attendance_v2_schedule_proposals p
    join private.attendance_v2_schedule_versions v using(proposal_id)
    join private.attendance_v2_privilege_bindings b on b.version=p.binding_version
     and (b.organization_id,b.employer_id,b.office_id,b.staff_id)=(p_org,p.employer_id,p.office_id,p.worker_id)
     and b.active and b.valid_from<=p_day and p_day<b.valid_until
    join private.attendance_v2_identity_revisions a on a.version=b.assignment_version
     and (a.kind,a.organization_id,a.legacy_staff_id,a.employer_id,a.staff_id)
          =('assignment',p_org,p_staff,p.employer_id,p.worker_id)
     and a.state='approved' and daterange(a.effective_from,a.effective_until,'[)') @> p_day
    join private.attendance_v2_identity_staff w on (w.employer_id,w.staff_id,w.person_id)
      =(p.employer_id,p.worker_id,p.worker_person_id)
    where (p.organization_id,p.work_date,p.employer_id,p.worker_id)=
       (p_org,p_day,(p_scope->>'employerId')::uuid,(p_scope->>'workerId')::uuid)
     and p.source_pin=private.attendance_v2_schedule_digest(p.source_snapshot)
     and (not p_employee or (private.resolve_attendance_v2_identity_person_at(
       p.employer_id,p.worker_id,auth.uid(),statement_timestamp())->>'personId')::uuid=w.person_id);
 end if;
 return jsonb_build_object('scheduleHistory',history,'cancelledPlans',cancelled,'confirmedPlans',confirmed);
end $$;
revoke all on function private.attendance_planned_as(uuid,uuid,date,text),
 private.attendance_shift_slices(jsonb,uuid,uuid,date),
 private.attendance_shift_history(uuid,uuid,date,boolean,jsonb)
 from public,anon,authenticated,service_role,mcp_import;

-- Keep the existing daily evidence, results and close pins unchanged.
-- Historical plans have no effect on attendance or pay calculations.
create or replace function private.attendance_present_day(p_org uuid,p_staff uuid,p_day date,p_detail boolean,p_employee boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 fact jsonb; card jsonb; history jsonb; evidence jsonb; lots jsonb; can_open boolean; item jsonb; previous_duty jsonb;
begin
 if p_employee and private.attendance_payee(p_org,p_staff,p_day,p_day+1) is distinct from auth.uid() then
    return jsonb_build_object('workDate',p_day,'status','excluded','reason','outside','workedSeconds',null); end if;
 fact:=private.attendance_day_input(p_org,p_staff,p_day,false);
 if fact->>'status'='excluded' then return fact-'pin'; end if;
 card:=jsonb_build_object('workDate',p_day,'pin',fact->'pin','status',fact->'status','reason',fact->'reason',
    'workedSeconds',fact->'workedSeconds','plannedSeconds',fact->'plannedSeconds','nonwork',fact->'nonwork',
    'holiday',fact#>'{rule,statutory}','holidayKind',fact#>'{rule,holidayKind}',
    'pairedDate',fact#>'{rule,pairedDate}','originalSide',fact#>'{rule,originalSide}',
    'paidLeaveSeconds',fact->'paidLeaveSeconds','fullLeave',fact->'fullLeave',
    'pending',coalesce((select jsonb_agg(e.event_id order by e.revision) from private.attendance_live_events(p_org,p_staff,p_day) e
      where e.state='pending'),'[]'));
 if not p_detail then return card; end if;
 evidence:='[]'::jsonb;
 for item in select value from jsonb_array_elements(fact->'sources') loop
    if item->>'kind'='visit' then
      can_open:=private.can_record_action_for_client(p_org,(item->>'client_id')::uuid,'view')
         and private.has_management_permission(p_org,auth.uid(),'reports');
    else
      can_open:=private.get_member_internal_work_scope(p_org,auth.uid(),'view')='all'
        or (private.get_member_internal_work_scope(p_org,auth.uid(),'view')='assigned'
            and p_staff=private.get_actor_staff_id(p_org,auth.uid()));
    end if;
    evidence:=evidence||jsonb_build_array(jsonb_build_object('kind',item->'kind','state',item->'state',
      'start',item->'starts','end',item->'ends','origin',item->'origin','continued',item->'continued',
      'continues',item->'finish','revision',left(item->>'version_pin',10),
      'breaks',private.attendance_duration((item->>'breaks')::int4multirange),
      'claim',case when can_open and not p_employee and item->>'kind'='visit' and item->>'state'='approved'
        and private.attendance_can_claim(p_org,p_staff,(item->>'source_id')::uuid)
          then private.attendance_claim_state(p_org,(item->>'source_id')::uuid) end,
      'recordId',case when can_open then item->'source_id' end,'clientId',case when can_open then item->'client_id' end));
 end loop;
 select coalesce(jsonb_agg(jsonb_build_object('id',e.event_id,'previous',e.prior_id,'kind',e.kind,'state',e.state,
    'actor',p.name,'at',e.recorded_at,'reason',e.reason,'start',e.start_second,'end',e.end_second,
    'seconds',private.attendance_duration(e.credited),'mine',e.originator=auth.uid(),
    'external',e.external_work,'continuityId',e.continuity_id,'continued',e.continuity_pin is not null or e.cross_midnight,
    'nonworkCorrection',e.nonwork_id is not null,
    'unit',e.leave_unit,'leaveId',e.leave_id,'minutes',e.charged_minutes,
    'active',not exists(select from private.attendance_work_events n where n.prior_id=e.event_id))
    order by e.revision desc),'[]') into history
 from private.attendance_work_events e left join public.profiles p on p.id=e.actor_id and p.deleted_at is null
 where (e.organization_id,e.staff_id,e.work_date)=(p_org,p_staff,p_day);
 select coalesce(jsonb_agg(to_jsonb(g) order by expires,id),'[]') into lots
    from private.attendance_leave_lots(p_org,p_staff,p_day) g;
 if not p_employee or private.attendance_payee(p_org,p_staff,p_day-1,p_day)=auth.uid() then
   previous_duty:=private.attendance_previous_duty(p_org,p_staff,p_day);
 end if;
 return card||private.attendance_shift_history(p_org,p_staff,p_day,p_employee,fact->'scope')
   ||jsonb_build_object('previousDuty',previous_duty->'eventId','previousDutyPin',previous_duty->'pin',
   'allowMidnight',fact#>>'{scope,assignmentVersion}' is not null,
   'continuationUntil',coalesce(upper((fact->>'carried')::int4multirange),0),
   'sources',evidence,'history',history,'lots',lots,
   'restSeconds',private.attendance_duration((fact->>'rests')::int4multirange),
   'interruptedBreaks',coalesce((select jsonb_agg(jsonb_build_array(lower(r),upper(r)) order by lower(r))
      from unnest((fact->>'interrupted')::int4multirange) r),'[]'),
    'visitSeconds',fact->'visitSeconds','internalSeconds',fact->'internalSeconds','supplementSeconds',fact->'supplementSeconds',
    'intervals',coalesce((select jsonb_agg(jsonb_build_array(lower(r),upper(r)) order by lower(r))
      from unnest((fact->>'worked')::int4multirange) r),'[]'),
    'plans',coalesce((select jsonb_agg(jsonb_build_array(lower(r),upper(r)) order by lower(r))
      from unnest((fact->>'planned')::int4multirange) r),'[]'));
end $$;
