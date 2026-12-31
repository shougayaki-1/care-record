-- #299. The signed opening lot is a setting, never an application or a
-- result. Its issuer attests conversion, scope, pay treatment and the
-- worker's right to request this kind of leave. A self-read grant alone
-- does not authorize a request. No default policy, importer role or seed.
create table private.attendance_v2_leave_entitlements (
  entitlement_id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  employer_id uuid not null, worker_id uuid not null, actor_id uuid not null references auth.users(id),
  binding_version bigint not null references private.attendance_v2_privilege_bindings,
  payroll_version bigint not null references private.attendance_v2_identity_revisions,
  policy_version uuid not null, type_id uuid not null,
  kind text not null check(kind in ('statutory','custom')),
  label text not null check(length(label) between 1 and 48 and label=btrim(label) and label !~ '[[:cntrl:]]'),
  hire_date date not null, attendance_basis uuid not null, grant_basis uuid not null unique,
  request_mandate uuid not null unique, approved_by uuid not null references auth.users(id),
  approved_at timestamptz not null, valid_from date not null, expires date not null,
  day_minutes integer not null check(day_minutes between 2 and 1440 and day_minutes%2=0),
  granted_minutes integer not null check(granted_minutes>=0),
  carried_minutes integer not null check(carried_minutes>=0), carry_basis uuid,
  consumed_minutes integer not null check(consumed_minutes>=0),
  full_day boolean, half_boundary integer check(half_boundary between 1 and 1439),
  hourly_available integer check(hourly_available>=0), paid boolean not null,
  required_half_days integer check(required_half_days>=0),
  credited_half_days integer check(credited_half_days>=0), due date, obligation_basis uuid,
  foreign key(employer_id,worker_id) references private.attendance_v2_identity_staff(employer_id,staff_id),
  check(isfinite(hire_date) and hire_date<=valid_from and valid_from<expires and isfinite(expires)),
  check(isfinite(approved_at) and approved_by<>actor_id and request_mandate<>grant_basis),
  check(kind<>'statutory' or (paid and label='年次有給休暇')),
  check((carried_minutes>0)=(carry_basis is not null)),
  check(granted_minutes+carried_minutes between consumed_minutes and 14400000),
  check(num_nonnulls(required_half_days,credited_half_days,due,obligation_basis) in (0,4)),
  check(due is null or (isfinite(due) and due>=valid_from))
);
create index attendance_v2_leave_entitlements_actor
 on private.attendance_v2_leave_entitlements(organization_id,actor_id,valid_from,expires);
create table private.attendance_v2_leave_withdrawals(
  entitlement_id uuid primary key references private.attendance_v2_leave_entitlements,
  basis uuid not null unique, recorded_at timestamptz not null default clock_timestamp()
);
create table private.attendance_v2_leave_applications (
  ticket uuid primary key references private.attendance_v2_workflow_cases,
  request_id uuid not null unique,
  entitlement_id uuid not null references private.attendance_v2_leave_entitlements,
  unit text not null check(unit in ('day','am','pm','hour')),
  start_minute int, end_minute int,
  view_grant bigint not null references private.attendance_v2_privilege_events,
  approve_grant bigint not null references private.attendance_v2_privilege_events,
  schedule_version bigint not null references private.attendance_v2_schedule_versions,
  calendar_version bigint not null references private.attendance_v2_holiday_calendar_versions,
  charge_minutes int not null check(charge_minutes between 1 and 1440),
  scheduled_seconds int not null check(scheduled_seconds between 1 and 86400),
  paid_seconds int not null check(paid_seconds in (0,scheduled_seconds)),
  check((unit='hour' and start_minute is not null and end_minute is not null and start_minute>=0
         and end_minute<=1440 and end_minute>start_minute and (end_minute-start_minute)%60=0)
     or (unit<>'hour' and start_minute is null and end_minute is null))
);
create index attendance_v2_leave_applications_lot on private.attendance_v2_leave_applications(entitlement_id);
-- One immutable posting per approval. Cancellation/reassessment appends
-- its exact inverse. Scheduled absence is not a worked-time interval.
create table private.attendance_v2_leave_movements (
  ticket uuid not null references private.attendance_v2_leave_applications,
  reversed boolean not null, basis uuid unique not null,
  balance_minutes int not null, schedule_seconds int not null, payroll_seconds int not null,
  recorded_at timestamptz not null default clock_timestamp(), primary key(ticket,reversed),
  check((balance_minutes>0)=reversed and (schedule_seconds<0)=reversed),
  check(payroll_seconds in (0,schedule_seconds))
);
do $$ declare t text; begin
 foreach t in array array['attendance_v2_leave_entitlements','attendance_v2_leave_withdrawals',
    'attendance_v2_leave_applications','attendance_v2_leave_movements'] loop
  execute format('alter table private.%I enable row level security',t);
  execute format('alter table private.%I force row level security',t);
  execute format('revoke all on table private.%I from public,anon,authenticated,service_role,mcp_import',t);
  execute format('create trigger immutable_leave_entry before update or delete or truncate on private.%I
    for each statement execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end $$;

-- Balances reserve approved future usage too. Pending requests are inert.
-- Only eligible days count toward the explicitly attested obligation.
create function private.attendance_v2_leave_balance(e private.attendance_v2_leave_entitlements)
returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
   'remaining',e.granted_minutes+e.carried_minutes-e.consumed_minutes+coalesce(sum(m.balance_minutes),0),
   'hourly',e.hourly_available+coalesce(sum(m.balance_minutes) filter(where a.unit='hour'),0),
   'required',case when e.due is not null then greatest(0,e.required_half_days-e.credited_half_days+
     coalesce(sum(m.balance_minutes*2/e.day_minutes) filter(where a.unit<>'hour' and c.effective_day<=e.due),0)) end)
 from private.attendance_v2_leave_applications a join private.attendance_v2_leave_movements m using(ticket)
 join private.attendance_v2_workflow_cases c using(ticket) where a.entitlement_id=e.entitlement_id
$$;

-- Assignment and payroll are independent from the reviewer role. No
-- payroll amount or choice of the official pay source is made here.
create function private.attendance_v2_leave_scope(e private.attendance_v2_leave_entitlements,d date)
returns private.attendance_v2_privilege_bindings language plpgsql volatile security invoker set search_path='' as $$
declare b private.attendance_v2_privilege_bindings; t timestamptz:=clock_timestamp();
begin
 if d is null or d not between date '1000-01-01' and date '9999-12-30' or d<e.valid_from or d>=e.expires
   or e.approved_at>t or exists(select from private.attendance_v2_leave_withdrawals where entitlement_id=e.entitlement_id)
   or exists(select from private.attendance_v2_leave_entitlements other_lot
      where (other_lot.employer_id,other_lot.worker_id,other_lot.type_id)=(e.employer_id,e.worker_id,e.type_id)
        and other_lot.entitlement_id<>e.entitlement_id and other_lot.valid_from<=d and d<other_lot.expires
        and not exists(select from private.attendance_v2_leave_withdrawals w where w.entitlement_id=other_lot.entitlement_id))
   then return null; end if;
 select x.* into strict b from private.attendance_v2_privilege_bindings x
   join private.attendance_v2_identity_revisions emp on emp.version=x.employment_version
   join private.attendance_v2_identity_revisions a on a.version=x.assignment_version
   join private.attendance_v2_identity_live_revisions(e.employer_id,e.worker_id,t) pc
    on (pc.version,pc.kind,pc.employment_contract_id)=(e.payroll_version,'payroll',emp.entity_id)
   join public.staffs s on (s.organization_id,s.id,s.user_id)=(e.organization_id,a.legacy_staff_id,e.actor_id)
   where (x.version,x.organization_id,x.employer_id,x.staff_id)=(e.binding_version,e.organization_id,e.employer_id,e.worker_id)
     and s.deleted_at is null and s.archived_at is null and x.valid_from<=d and d<x.valid_until
     and a.effective_from<=d and (a.effective_until is null or d<a.effective_until)
     and emp.effective_from<=d and (emp.effective_until is null or d<emp.effective_until)
     and pc.effective_from<=d and (pc.effective_until is null or d<pc.effective_until)
     and private.attendance_v2_privilege_binding_is_current(x.version,t)
     and not exists(select from private.attendance_v2_identity_incident_state(e.employer_id,e.worker_id,d,d+1,t) i where i.blocked);
 return b;
exception when no_data_found or too_many_rows then return null;
end $$;

-- A leave request cannot turn a missing attendance day into zero hours.
-- Hold on conflicting attendance. Recheck source time at the last read.
create function private.attendance_v2_leave_conflict(b private.attendance_v2_privilege_bindings,d date,lo int,hi int)
returns boolean language plpgsql stable security invoker set search_path='' as $$
declare staff uuid; midnight timestamptz:=d::timestamp at time zone 'Asia/Tokyo';
  starts timestamptz:=midnight+lo*interval '1 second'; stops timestamptz:=midnight+hi*interval '1 second';
begin
 select legacy_staff_id into staff from private.attendance_v2_identity_revisions where version=b.assignment_version;
 return staff is null or exists(
    select from public.internal_work_records w where (w.organization_id,w.staff_id)=(b.organization_id,staff)
      and w.deleted_at is null and w.start_at<stops and starts<w.end_at)
  or exists(select from public.report_actual_staffs x join public.reports r on r.id=x.report_id
    where x.staff_id=staff and r.deleted_at is null
      and ((r.start_at<stops and starts<r.end_at) or ((r.start_at is null or r.end_at is null) and r.service_date=d)))
  or exists(select from private.attendance_v2_manual_initial_submissions x
    where (x.employer_id,x.worker_id,x.work_date)=(b.employer_id,b.staff_id,d)
      and (private.attendance_v2_manual_initial_interval_seconds(d,x.intervals) is distinct from x.provisional_worked_seconds
       or exists(select from jsonb_array_elements(x.intervals) i where i->>'kind'='work' and
         (i->>'startSecond')::bigint<extract(epoch from stops) and extract(epoch from starts)<(i->>'endSecond')::bigint)
       or exists(select from private.attendance_v2_manual_revision_events y cross join lateral jsonb_array_elements(y.intervals) i
         where y.initial_revision=x.revision and i->>'kind'='work' and
          (i->>'startSecond')::bigint<extract(epoch from stops) and extract(epoch from starts)<(i->>'endSecond')::bigint)))
  or exists(select from private.attendance_v2_visit_duty_declarations x
    where (x.employer_id,x.worker_id,x.work_date)=(b.employer_id,b.staff_id,d)
      and not exists(select from private.attendance_v2_visit_duty_declarations y where y.previous_id=x.declaration_id)
      and (not x.complete or private.attendance_v2_visit_duty_payload(x.duty_kind,x.intervals,x.complete) is null
       or exists(select from jsonb_array_elements(x.intervals) i where i->>'kind'='work' and
          (i->>'startSecond')::int<hi and lo<(i->>'endSecond')::int)))
  or exists(select from private.attendance_v2_punch_receipts p
    where (p.employer_id,p.worker_id)=(b.employer_id,b.staff_id)
     and p.occurred_ms>=extract(epoch from starts)*1000 and p.occurred_ms<extract(epoch from stops)*1000)
  or private.attendance_v2_manual_review_competing(b.organization_id,staff,b.staff_id,d);
end $$;
-- Resolve the actual, independently confirmed calendar and a matching
-- current #294 version. Never infer holidays, half-day boundaries, daily
-- conversion, or pay entitlement from a shift.
create function private.attendance_v2_leave_facts(
 e private.attendance_v2_leave_entitlements,d date,mode_pin bigint,u text,from_min int,to_min int)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare b private.attendance_v2_privilege_bindings; cal jsonb; sh jsonb; coverage integer;
  lo int:=0; hi int:=86400; charge int; person uuid; staff uuid;
begin
 b:=private.attendance_v2_leave_scope(e,d);
 if b.version is null or not exists(select from private.attendance_v2_office_controls
   where (organization_id,state_version,mode)=(e.organization_id,mode_pin,'formal')) then return null; end if;
 if u='hour' then
   if from_min is null or to_min is null or from_min<0 or to_min>1440 or to_min<=from_min or (to_min-from_min)%60<>0
     or e.hourly_available is null then return null; end if;
   lo:=from_min*60; hi:=to_min*60; charge:=to_min-from_min;
 elsif from_min is not null or to_min is not null then return null;
 elsif u='day' and e.full_day then charge:=e.day_minutes;
 elsif u in ('am','pm') and e.half_boundary is not null then
   if u='am' then hi:=e.half_boundary*60; else lo:=e.half_boundary*60; end if;
   charge:=e.day_minutes/2;
 else return null; end if;
 if private.attendance_v2_leave_conflict(b,d,lo,hi) is not false then return null; end if;
 cal:=private.resolve_attendance_v2_holiday_calendar(b.organization_id,b.employer_id,b.office_id,b.staff_id,
   b.assignment_version,b.employment_version,d,d+1,mode_pin);
 if cal->>'status' is distinct from 'approved' or cal#>>'{days,0,scheduledHoliday}' is distinct from 'false'
    or cal#>>'{days,0,statutoryHoliday}' is distinct from 'false' then return null; end if;
 select s.person_id,a.legacy_staff_id into strict person,staff
   from private.attendance_v2_identity_revisions a join private.attendance_v2_identity_staff s
   on (s.employer_id,s.staff_id)=(a.employer_id,a.staff_id) where a.version=b.assignment_version;
 sh:=private.attendance_v2_complete_schedule_snapshot(b.organization_id,b.employer_id,b.office_id,b.staff_id,
   person,b.assignment_version,b.employment_version,staff,d,d+1,mode_pin);
 if sh#>>'{days,0,kind}' is distinct from 'scheduled' then return null; end if;
 select sum(greatest(0,least((x->>'endSecond')::int,hi)-greatest((x->>'startSecond')::int,lo)))
   into coverage from jsonb_array_elements(sh#>'{days,0,intervals}') x;
 if coverage is null or coverage<=0 or (u='hour' and coverage<>hi-lo) then return null; end if;
 return jsonb_build_object('charge',charge,'scheduled',coverage,'paid',case when e.paid then coverage else 0 end,
    'schedule',sh#>'{days,0,version}','calendar',cal#>'{days,0,version}');
end $$;

create function private.attendance_v2_leave_applicable(c private.attendance_v2_workflow_cases,
 a private.attendance_v2_leave_applications,check_balance boolean)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare e private.attendance_v2_leave_entitlements; bal jsonb;
begin
 select * into e from private.attendance_v2_leave_entitlements where entitlement_id=a.entitlement_id;
 if not found or (c.organization_id,c.employer_id,c.worker_id,c.actor_id,c.ticket,c.purpose) is distinct from
  (e.organization_id,e.employer_id,e.worker_id,e.actor_id,a.ticket,'leave_effect') then return false; end if;
 if check_balance then
   if (clock_timestamp() at time zone 'Asia/Tokyo')::date>=e.expires then return false; end if;
   bal:=private.attendance_v2_leave_balance(e);
   if (bal->>'remaining')::int<a.charge_minutes or
     (a.unit='hour' and coalesce((bal->>'hourly')::int,0)<a.charge_minutes) then return false; end if;
 end if;
 return private.attendance_v2_leave_facts(e,c.effective_day,c.mode_version,a.unit,a.start_minute,a.end_minute)
    is not distinct from jsonb_build_object('charge',a.charge_minutes,'scheduled',a.scheduled_seconds,'paid',a.paid_seconds,
      'schedule',a.schedule_version,'calendar',a.calendar_version);
end $$;

-- A service-only read for authorized scheduling and payroll consumers.
-- No visible result is a zero on missing evidence. The native lane never
-- reads synthetic comparison effects as formal time.
create function private.attendance_v2_leave_seconds(p_org uuid,p_employer uuid,p_worker uuid,p_day date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_workflow_cases; a private.attendance_v2_leave_applications; result jsonb;
begin
 for c in select x.* from private.attendance_v2_workflow_cases x
    join private.attendance_v2_leave_applications y using(ticket)
    where (x.organization_id,x.employer_id,x.worker_id,x.effective_day)=(p_org,p_employer,p_worker,p_day)
      and not exists(select from private.attendance_v2_workflow_events v where v.ticket=x.ticket and v.action in ('cancel','reject'))
      and not exists(select from private.attendance_v2_workflow_revocations r where r.ticket=x.ticket)
 loop
   select * into strict a from private.attendance_v2_leave_applications where ticket=c.ticket;
   if result is not null or not exists(select from private.attendance_v2_leave_movements m where m.ticket=c.ticket and not m.reversed)
     or exists(select from private.attendance_v2_leave_movements m where m.ticket=c.ticket and m.reversed)
     or private.attendance_v2_leave_applicable(c,a,false) is not true then return null; end if;
   select jsonb_build_object('scheduleSeconds',a.scheduled_seconds,'payrollSeconds',a.paid_seconds,
     'source',c.source_version,'payrollVersion',e.payroll_version,'fullDay',a.unit='day') into strict result
     from private.attendance_v2_leave_entitlements e where e.entitlement_id=a.entitlement_id;
 end loop;
 return coalesce(result,'{"scheduleSeconds":0,"payrollSeconds":0,"source":null,"payrollVersion":null,"fullDay":false}'::jsonb);
end $$;

-- #291 checks the worker independently from the expired reviewer's mandate.
create function private.attendance_v2_leave_reissue_current(c private.attendance_v2_workflow_cases)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare a private.attendance_v2_leave_applications; t timestamptz:=clock_timestamp();
begin
 select * into a from private.attendance_v2_leave_applications where ticket=c.ticket;
 if not found or auth.uid() is distinct from c.actor_id or not private.attendance_v2_privilege_session_at(t)
   or not private.attendance_v2_ordinary_active_member(c.organization_id,c.actor_id,t)
   or private.resolve_attendance_v2_identity_person_at(c.employer_id,c.worker_id,c.actor_id,t)-'authorizationDate'
      is distinct from c.actor_proof-'authorizationDate'
   or not exists(select from private.attendance_v2_self_read_grants g
       join private.attendance_v2_identity_revisions r on r.version=c.assignment_version and r.legacy_staff_id=g.staff_id
       join public.organization_members m on (m.id,m.organization_id,m.user_id)=(g.membership_id,g.organization_id,g.actor_id)
       join public.profiles p on p.id=g.actor_id and p.last_organization_id=g.organization_id and p.deleted_at is null
       where (g.organization_id,g.actor_id,g.grant_version)=(c.organization_id,c.actor_id,c.grant_version)
         and g.revoked_at is null) then return false; end if;
 return private.attendance_v2_leave_applicable(c,a,true);
end $$;

create function private.attendance_v2_reissue_leave_application(p_old uuid,p_new uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare a private.attendance_v2_leave_applications; c private.attendance_v2_workflow_cases; rev jsonb;
begin
 select * into a from private.attendance_v2_leave_applications where ticket=p_old;
 if not found then return false; end if;
 select * into strict c from private.attendance_v2_workflow_cases where ticket=p_new;
 rev:=private.attendance_v2_workflow_reviewer(c,clock_timestamp());
 a.ticket:=p_new; a.request_id:=gen_random_uuid();
 a.view_grant:=(rev->>'viewGrant')::bigint; a.approve_grant:=(rev->>'approveGrant')::bigint;
 if private.attendance_v2_leave_applicable(c,a,true) is not true or auth.uid() is distinct from c.actor_id then return false; end if;
 insert into private.attendance_v2_leave_applications select (a).*;
 insert into private.attendance_v2_workflow_details values(c.ticket,array[a.charge_minutes,0,a.scheduled_seconds,a.paid_seconds,1]::bigint[]);
 return true;
end $$;

-- Delegate legacy cases to the existing gate unchanged. For new leave,
-- the employment binding covers both today and the requested date; the
-- original actual-source lookup is bounded at today, not a future actual.
alter function private.attendance_v2_workflow_current(private.attendance_v2_workflow_cases)
 rename to attendance_v2_workflow_before_leave;
create function private.attendance_v2_workflow_current(c private.attendance_v2_workflow_cases)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare t timestamptz:=clock_timestamp(); a private.attendance_v2_leave_applications; rev jsonb;
   e private.attendance_v2_leave_entitlements; b private.attendance_v2_privilege_bindings;
   today date:=(t at time zone 'Asia/Tokyo')::date;
begin
 if c.purpose<>'leave_effect' then return private.attendance_v2_workflow_before_leave(c); end if;
 select * into a from private.attendance_v2_leave_applications where ticket=c.ticket;
 if not found then return private.attendance_v2_workflow_before_leave(c); end if;
 select * into strict e from private.attendance_v2_leave_entitlements where entitlement_id=a.entitlement_id;
 b:=private.attendance_v2_leave_scope(e,c.effective_day);
 if b.assignment_version is distinct from c.assignment_version or e.actor_id<>c.actor_id then return false; end if;
 rev:=private.attendance_v2_workflow_reviewer(c,t);
 if (rev->>'reviewer',rev->>'staff',rev->>'assignment',rev->>'binding',rev->>'viewGrant',rev->>'approveGrant')
    is distinct from (c.reviewer::text,c.reviewer_staff::text,c.reviewer_assignment::text,b.version::text,a.view_grant::text,a.approve_grant::text)
    then return false; end if;
 c.actor_proof:=c.actor_proof||jsonb_build_object('authorizationDate',today);
 c.reviewer_proof:=c.reviewer_proof||jsonb_build_object('authorizationDate',today);
 c.effective_day:=least(today,c.effective_day);
 return private.attendance_v2_workflow_before_leave(c);
end $$;
-- The existing review endpoint performs the session lock, workflow state
-- transition and audit. Keep the stage-two comparison writer independent.
create or replace function private.attendance_v2_approve_leave_effect()
returns trigger language plpgsql security invoker set search_path='' as $$
declare c private.attendance_v2_workflow_cases; a private.attendance_v2_leave_applications;
begin
 select * into strict c from private.attendance_v2_workflow_cases where ticket=new.ticket;
 if c.purpose<>'leave_effect' then return new; end if;
 if c.reviewer<>new.actor_id or c.reviewer is distinct from auth.uid()
   or private.attendance_v2_workflow_current(c) is not true then raise check_violation; end if;
 -- Cancellation and #455 follow-up already key off this private origin.
 -- No comparison, extra disclosure, or permission is issued for a real request.
 insert into private.attendance_v2_comparison_intakes(decision_id,organization_id,actor_id,employer_id,worker_id,
  assignment_version,mode_version,grant_version,purpose,source_version,effective_day,expires_at,approval_basis)
 values(c.ticket,c.organization_id,c.actor_id,c.employer_id,c.worker_id,c.assignment_version,c.mode_version,
  c.grant_version,c.purpose,c.source_version,c.effective_day,c.expires_at,new.event_id);
 select * into a from private.attendance_v2_leave_applications where ticket=c.ticket;
 if found then
   -- Serialize consumption of the same opening lot even on different dates.
   perform 1 from private.attendance_v2_leave_entitlements where entitlement_id=a.entitlement_id for update;
   perform private.attendance_v2_dependency_lock(c.organization_id);
   if private.attendance_v2_leave_applicable(c,a,true) is not true or exists(
      select from private.attendance_v2_workflow_cases x
      join private.attendance_v2_workflow_applied y using(ticket)
      where (x.employer_id,x.worker_id,x.effective_day,x.purpose)=(c.employer_id,c.worker_id,c.effective_day,c.purpose)
       and x.ticket<>c.ticket and not exists(select from private.attendance_v2_comparison_cancellations z where z.source_version=x.source_version))
     then raise check_violation using constraint='attendance_v2_leave_approval_held'; end if;
   insert into private.attendance_v2_leave_movements(ticket,reversed,basis,balance_minutes,schedule_seconds,payroll_seconds)
    values(c.ticket,false,new.event_id,-a.charge_minutes,a.scheduled_seconds,a.paid_seconds);
 else
   insert into private.attendance_v2_leave_effect_sources
    select * from private.attendance_v2_leave_effect_requests where source_version=c.source_version;
   if not found then raise check_violation; end if;
 end if;
 insert into private.attendance_v2_workflow_applied values(c.ticket,new.event_id);
 return new;
end $$;
create function private.attendance_v2_reverse_application()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 insert into private.attendance_v2_leave_movements(ticket,reversed,basis,balance_minutes,schedule_seconds,payroll_seconds)
   select m.ticket,true,new.cancellation_basis,-m.balance_minutes,-m.schedule_seconds,-m.payroll_seconds
   from private.attendance_v2_workflow_cases c join private.attendance_v2_leave_movements m using(ticket)
   where c.source_version=new.source_version and not m.reversed;
 return new;
end $$;
create trigger reverse_leave_application after insert on private.attendance_v2_comparison_cancellations
 for each row execute function private.attendance_v2_reverse_application();

create function private.attendance_v2_leave_receipt()
returns trigger language plpgsql security invoker set search_path='' as $$
declare c private.attendance_v2_workflow_cases; office uuid; change_key uuid;
begin
 if tg_table_name='attendance_v2_workflow_events' then
   if not exists(select from private.attendance_v2_leave_applications a where a.ticket=new.ticket) then return new; end if;
   change_key:=new.event_id;
 else change_key:=new.basis;
 end if;
 select * into strict c from private.attendance_v2_workflow_cases where ticket=new.ticket;
 select b.office_id into strict office from private.attendance_v2_leave_applications a
   join private.attendance_v2_leave_entitlements e using(entitlement_id)
   join private.attendance_v2_privilege_bindings b on b.version=e.binding_version where a.ticket=c.ticket;
 perform private.attendance_v2_capture_dependency_change('schedule','leave:'||change_key::text,
   c.organization_id,c.employer_id,office,c.worker_id,c.effective_day,c.effective_day+1,'time');
 return new;
end $$;
create trigger leave_pending_receipt after insert on private.attendance_v2_workflow_events
 for each row when(new.action in ('submit','reject')) execute function private.attendance_v2_leave_receipt();
create trigger leave_change_receipt after insert on private.attendance_v2_leave_movements
 for each row execute function private.attendance_v2_leave_receipt();

create function private.attendance_v2_leave_summary(e private.attendance_v2_leave_entitlements)
returns jsonb language sql stable security invoker set search_path='' as $$
 select private.attendance_v2_leave_balance(e)||jsonb_build_object(
   'label',e.label,'kind',e.kind,'expires',e.expires,'due',e.due,'dayMinutes',e.day_minutes,
   'fullDay',e.full_day is true,'halfBoundary',e.half_boundary,'granted',e.granted_minutes,'carried',e.carried_minutes)
$$;

-- Read the current lot and one date's applications. Identity, schedule and
-- contract are never POST parameters. A retry with the same request id can
-- neither resubmit a cancelled case nor move a request to another date.
create function public.attendance_v2_own_leave(
 p_org uuid,p_mode bigint,p_grant bigint,p_day date,p_request uuid default null,
 p_lot uuid default null,p_unit text default null,p_from int default null,p_until int default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare staff uuid; b private.attendance_v2_privilege_bindings; e private.attendance_v2_leave_entitlements;
 c private.attendance_v2_workflow_cases; a private.attendance_v2_leave_applications; grant_pair jsonb;
 facts jsonb; task jsonb; result jsonb; choices jsonb:='[]'::jsonb; history jsonb:='[]'::jsonb;
begin
 if p_day is null or p_day not between date '1000-01-01' and date '9999-12-30'
   or auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
   or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true
   or current_setting('transaction_isolation')<>'read committed' then return null; end if;
 staff:=private.attendance_v2_actual_source_self_pin(p_org,p_mode,p_grant,clock_timestamp());
 if staff is null or not exists(select from public.profiles
    where id=auth.uid() and last_organization_id=p_org and deleted_at is null) then return null; end if;
 if p_request is null then
   if num_nonnulls(p_lot,p_unit,p_from,p_until)>0 then return null; end if;
   for e in select * from private.attendance_v2_leave_entitlements x
      where (x.organization_id,x.actor_id)=(p_org,auth.uid()) and x.valid_from<=p_day and p_day<x.expires
      order by x.kind desc,x.label,x.entitlement_id
   loop
     b:=private.attendance_v2_leave_scope(e,p_day);
     if b.version is null or (clock_timestamp() at time zone 'Asia/Tokyo')::date>=e.expires
       or not exists(select from private.attendance_v2_identity_revisions where version=b.assignment_version
       and legacy_staff_id=staff) or private.resolve_attendance_v2_identity_person_at(e.employer_id,e.worker_id,
       auth.uid(),clock_timestamp()) is null then continue; end if;
     choices:=choices||jsonb_build_array(private.attendance_v2_leave_summary(e)||jsonb_build_object('id',e.entitlement_id));
     if jsonb_array_length(choices)>48 then return null; end if;
   end loop;
   for c in select x.* from private.attendance_v2_workflow_cases x join private.attendance_v2_leave_applications y using(ticket)
     where (x.organization_id,x.actor_id,x.mode_version,x.grant_version,x.effective_day)=(p_org,auth.uid(),p_mode,p_grant,p_day)
       and not exists(select from private.attendance_v2_workflow_revocations r where r.ticket=x.ticket)
     order by x.expires_at desc limit 30
   loop
     task:=public.attendance_v2_workflow(p_org,c.ticket,'read');
     if task is not null then history:=history||jsonb_build_array(jsonb_build_object('ticket',c.ticket,'phase',task->>'phase')); end if;
   end loop;
   result:=jsonb_build_object('choices',choices,'history',history);
 else
   select * into strict e from private.attendance_v2_leave_entitlements
     where (organization_id,actor_id,entitlement_id)=(p_org,auth.uid(),p_lot);
   perform 1 from private.attendance_v2_identity_employers where employer_id=e.employer_id for no key update;
   perform 1 from private.attendance_v2_leave_entitlements where entitlement_id=e.entitlement_id for update;
   select * into a from private.attendance_v2_leave_applications where request_id=p_request;
   if found then
     if (a.entitlement_id,a.unit,a.start_minute,a.end_minute) is distinct from (p_lot,p_unit,p_from,p_until)
       or not exists(select from private.attendance_v2_workflow_cases where ticket=a.ticket and effective_day=p_day
          and mode_version=p_mode and grant_version=p_grant and actor_id=auth.uid())
       or public.attendance_v2_workflow(p_org,a.ticket,'read') is null then return null; end if;
     result:=jsonb_build_object('ticket',a.ticket);
   else
     b:=private.attendance_v2_leave_scope(e,p_day);
     if b.version is null or not exists(select from private.attendance_v2_identity_revisions
       where version=b.assignment_version and legacy_staff_id=staff)
       or exists(select from private.attendance_v2_workflow_cases x join private.attendance_v2_leave_applications y using(ticket)
          where (x.employer_id,x.worker_id,x.effective_day)=(e.employer_id,e.worker_id,p_day)
            and not exists(select from private.attendance_v2_workflow_revocations r where r.ticket=x.ticket)
            and not exists(select from private.attendance_v2_workflow_events z where z.ticket=x.ticket and z.action in ('reject','cancel')))
       then return null; end if;
     c.organization_id:=p_org; c.employer_id:=e.employer_id; c.worker_id:=e.worker_id; c.actor_id:=auth.uid();
     c.actor_proof:=private.resolve_attendance_v2_identity_person_at(e.employer_id,e.worker_id,c.actor_id,clock_timestamp());
     c.mode_version:=p_mode; c.grant_version:=p_grant; c.assignment_version:=b.assignment_version;
     c.effective_day:=p_day; c.purpose:='leave_effect';
     grant_pair:=private.attendance_v2_workflow_reviewer(c,clock_timestamp());
     if (grant_pair->>'binding')::bigint is distinct from b.version then return null; end if;
     facts:=private.attendance_v2_leave_facts(e,p_day,p_mode,p_unit,p_from,p_until);
     if facts is null then return null; end if;
     c.ticket:=gen_random_uuid(); c.source_version:=gen_random_uuid(); c.authority_id:=gen_random_uuid();
     c.reviewer:=(grant_pair->>'reviewer')::uuid; c.reviewer_staff:=(grant_pair->>'staff')::uuid;
     c.reviewer_assignment:=(grant_pair->>'assignment')::bigint; c.reviewer_proof:=grant_pair->'proof';
     -- The authority is checked at each use. This finite deadline only
     -- bounds the case, not the retention of the approved movement.
     c.expires_at:=greatest(clock_timestamp(),p_day::timestamp at time zone 'Asia/Tokyo')+interval '31 days';
     insert into private.attendance_v2_workflow_cases select (c).*;
     insert into private.attendance_v2_leave_applications values(c.ticket,p_request,e.entitlement_id,p_unit,p_from,p_until,
       (grant_pair->>'viewGrant')::bigint,(grant_pair->>'approveGrant')::bigint,
       (facts->>'schedule')::bigint,(facts->>'calendar')::bigint,(facts->>'charge')::int,
       (facts->>'scheduled')::int,(facts->>'paid')::int) returning * into a;
     if private.attendance_v2_leave_applicable(c,a,true) is not true then raise check_violation; end if;
     insert into private.attendance_v2_workflow_details values(c.ticket,array[a.charge_minutes,0,a.scheduled_seconds,a.paid_seconds,1]::bigint[]);
     task:=public.attendance_v2_workflow(p_org,c.ticket,'submit');
     if task->>'phase' is distinct from 'submit' then raise check_violation; end if;
     perform private.create_notification(c.reviewer,p_org,'attendance.pending',null,null,c.ticket);
     result:=jsonb_build_object('ticket',c.ticket);
   end if;
 end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,outcome)
 values(p_org,auth.uid(),case when p_request is null then 'attendance_v2.leave.balance' else 'attendance_v2.leave.request' end,
   'attendance_v2_leave',coalesce(result->>'ticket',p_day::text),auth.jwt()->>'session_id','success');
 if private.attendance_v2_privilege_session_at(clock_timestamp()) is not true
    or private.attendance_v2_actual_source_self_pin(p_org,p_mode,p_grant,clock_timestamp()) is distinct from staff
    then raise check_violation; end if;
 return result;
exception when no_data_found or too_many_rows or integrity_constraint_violation or serialization_failure or deadlock_detected
 or data_exception then return null;
end $$;
create function public.read_attendance_v2_leave_application(p_org uuid,p_ticket uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_workflow_cases; a private.attendance_v2_leave_applications;
 e private.attendance_v2_leave_entitlements; task jsonb; result jsonb;
begin
 task:=public.attendance_v2_workflow(p_org,p_ticket,'read');
 if task->>'purpose' is distinct from 'leave_effect' then return null; end if;
 select * into strict c from private.attendance_v2_workflow_cases where ticket=p_ticket;
 select * into strict a from private.attendance_v2_leave_applications where ticket=p_ticket;
 select * into strict e from private.attendance_v2_leave_entitlements where entitlement_id=a.entitlement_id;
 result:=private.attendance_v2_leave_summary(e)||jsonb_build_object(
   'worker',(select s.name from public.staffs s join private.attendance_v2_identity_revisions r on r.legacy_staff_id=s.id
      where r.version=c.assignment_version and s.organization_id=c.organization_id and s.user_id=c.actor_id),
   'phase',task->>'phase','unit',a.unit,'start',a.start_minute,'end',a.end_minute,'charge',a.charge_minutes,
   'scheduled',a.scheduled_seconds,'paid',a.paid_seconds,
   'current',private.attendance_v2_leave_applicable(c,a,task->>'phase'='submit'));
 if private.attendance_v2_workflow_current(c) is not true then raise check_violation; end if;
 return result;
exception when no_data_found or too_many_rows or integrity_constraint_violation or serialization_failure or deadlock_detected
 or data_exception then return null;
end $$;
revoke all on function
 private.attendance_v2_leave_balance(private.attendance_v2_leave_entitlements),
 private.attendance_v2_leave_scope(private.attendance_v2_leave_entitlements,date),
 private.attendance_v2_leave_conflict(private.attendance_v2_privilege_bindings,date,int,int),
 private.attendance_v2_leave_facts(private.attendance_v2_leave_entitlements,date,bigint,text,int,int),
 private.attendance_v2_leave_applicable(private.attendance_v2_workflow_cases,private.attendance_v2_leave_applications,boolean),
 private.attendance_v2_leave_seconds(uuid,uuid,uuid,date),
 private.attendance_v2_leave_reissue_current(private.attendance_v2_workflow_cases),
 private.attendance_v2_reissue_leave_application(uuid,uuid),
 private.attendance_v2_workflow_before_leave(private.attendance_v2_workflow_cases),
 private.attendance_v2_workflow_current(private.attendance_v2_workflow_cases),
 private.attendance_v2_approve_leave_effect(), private.attendance_v2_reverse_application(),
 private.attendance_v2_leave_receipt(), private.attendance_v2_leave_summary(private.attendance_v2_leave_entitlements),
 public.attendance_v2_own_leave(uuid,bigint,bigint,date,uuid,uuid,text,int,int),
 public.read_attendance_v2_leave_application(uuid,uuid)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.attendance_v2_own_leave(uuid,bigint,bigint,date,uuid,uuid,text,int,int),
 public.read_attendance_v2_leave_application(uuid,uuid) to authenticated;

-- Automatic withdrawal applies to comparisons. A real approval can only
-- be cancelled by the reviewer. Re-evaluate changed time/rules on every
-- read and downstream adoption, holding conflicts without consuming twice.
create or replace function private.attendance_v2_reassess_on_change()
returns trigger language plpgsql security invoker set search_path='' as $$
declare
  org uuid; employer uuid; worker uuid; work_day date; first_day date;
  kind text:=tg_argv[0]; rev bigint; selected uuid;
begin
  case kind
    when 'visit' then
      select new.organization_id,new.employer_id,new.worker_id,new.work_date,new.revision
        into org,employer,worker,work_day,rev;
    when 'manual' then
      if new.state<>'approved' then return new; end if;
      select new.organization_id,new.employer_id,new.worker_id,new.work_date,new.version
        into org,employer,worker,work_day,rev;
    when 'revision' then
      if new.action<>'approve' then return new; end if;
      select s.organization_id,s.employer_id,s.worker_id,s.work_date,new.version
        into strict org,employer,worker,work_day,rev from private.attendance_v2_manual_initial_submissions s
        where s.revision=new.initial_revision and s.organization_id=new.organization_id;
    when 'schedule' then
      select p.organization_id,p.employer_id,p.worker_id,p.work_date,new.version
        into strict org,employer,worker,work_day,rev from private.attendance_v2_schedule_proposals p
        where p.proposal_id=new.proposal_id;
    when 'reopen' then
      select new.organization_id,new.employer_id,new.worker_id,new.corrected_work_date,new.reopened_head_version
        into org,employer,worker,work_day,rev;
    when 'close' then
      select new.organization_id,new.employer_id,new.worker_id,new.period_start,new.result_version
        into org,employer,worker,work_day,rev;
    when 'payroll' then
      select a.organization_id,a.employer_id,a.worker_id,a.period_start,new.close_result_version
        into strict org,employer,worker,work_day,rev from private.attendance_v2_month_close_artifacts a
        where a.result_version=new.close_result_version;
  end case;
  first_day:=date_trunc('month',work_day::timestamp)::date;
  for selected in
    select c.ticket from private.attendance_v2_workflow_cases c
    where (c.organization_id,c.employer_id,c.worker_id)=(org,employer,worker)
      and c.effective_day>=first_day and c.effective_day<first_day+interval '1 month'
      and case c.purpose
        when 'leave_effect' then not exists(select from private.attendance_v2_leave_applications l where l.ticket=c.ticket)
          and kind in ('schedule','manual','revision','visit') and c.effective_day=work_day
        when 'visit_comparison' then kind='visit' and c.effective_day=work_day
        when 'work_limit' then kind<>'payroll'
        when 'gross_lines' then kind<>'schedule'
        else false end
      and not exists(select from private.attendance_v2_workflow_revocations r where r.ticket=c.ticket)
      and not exists(select from private.attendance_v2_workflow_events e where e.ticket=c.ticket and e.action in ('cancel','reject'))
    order by c.ticket for update of c
  loop
    insert into private.attendance_v2_workflow_revocations(ticket) values(selected) on conflict do nothing;
    if found then
      insert into private.attendance_v2_reassessment(ticket,source_kind,source_revision) values(selected,kind,rev);
    end if;
  end loop;
  return new;
end$$;

create or replace function private.attendance_v2_link_workflow_receipt()
returns trigger language plpgsql security invoker set search_path='' as $$
declare
  chosen uuid;
  first_day date:=date_trunc('month',new.work_date::timestamp)::date;
begin
  -- Lock the same case as a concurrent reviewer. Keep the second observation
  -- only while the original mandate is current. Never extend its lifetime.
  for chosen in
    select c.ticket from private.attendance_v2_workflow_cases c
    join private.attendance_v2_office_controls o on o.organization_id=c.organization_id
    where (c.organization_id,c.employer_id,c.worker_id,c.mode_version)
       =(new.organization_id,new.employer_id,new.worker_id,new.mode_version)
      and o.mode='formal' and o.state_version=c.mode_version
      and c.effective_day>=first_day and c.effective_day<first_day+interval '1 month'
      and (c.purpose in ('gross_lines','work_limit') or
        (c.effective_day=new.work_date and (c.purpose='leave_effect' or
         (c.purpose='visit_comparison' and new.source_kind in ('visit-declaration','visit-review')))))
      and c.expires_at>clock_timestamp()
      and not exists(select from private.attendance_v2_workflow_events e where e.ticket=c.ticket and e.action in ('cancel','reject'))
      and (not exists(select from private.attendance_v2_workflow_revocations v where v.ticket=c.ticket)
        or exists(select from private.attendance_v2_reassessment a where a.ticket=c.ticket)
        or exists(select from private.attendance_v2_workflow_receipts previous_receipt where previous_receipt.ticket=c.ticket))
    order by c.ticket for update of c
  loop
    insert into private.attendance_v2_workflow_receipts values(chosen,new.source_kind,new.source_key)
      on conflict do nothing;
    -- New submissions, non-work changes and reviewer decisions can invalidate
    -- an existing result before a replacement approval is available.
    if not exists(select from private.attendance_v2_leave_applications l where l.ticket=chosen)
       and new.source_kind not in ('visit-declaration','manual-initial-review','manual-revision') then
      insert into private.attendance_v2_workflow_revocations(ticket) values(chosen) on conflict do nothing;
    end if;
  end loop;
  return new;
end$$;
