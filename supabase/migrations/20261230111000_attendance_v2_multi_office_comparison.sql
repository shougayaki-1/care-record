-- #288 internal comparison only, never a replacement for the single-office close.
-- No client role can supply a source, grant or accepted total.
create table private.attendance_v2_multi_office_days (
  version bigint primary key default nextval('private.attendance_v2_gate_version'::regclass),
  organization_id uuid not null references public.organizations(id),
  employer_id uuid not null, worker_id uuid not null, work_date date not null,
  previous_version bigint unique references private.attendance_v2_multi_office_days(version),
  sources jsonb not null check(jsonb_typeof(sources)='array' and jsonb_array_length(sources)>=2),
  worked_seconds integer not null check(worked_seconds between 1 and 86400),
  recorded_at timestamptz not null default clock_timestamp()
);
create index attendance_v2_multi_office_day_head on private.attendance_v2_multi_office_days
  (organization_id,employer_id,worker_id,work_date,version desc);
create unique index attendance_v2_multi_office_day_root on private.attendance_v2_multi_office_days
  (organization_id,employer_id,worker_id,work_date) where previous_version is null;
alter table private.attendance_v2_multi_office_days enable row level security;
alter table private.attendance_v2_multi_office_days force row level security;
revoke all on private.attendance_v2_multi_office_days from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_multi_office_days_immutable before update or delete or truncate
 on private.attendance_v2_multi_office_days for each statement execute function private.attendance_v2_privilege_immutable();

-- Validate all current manual assignments of one employer. Older releases'
-- single-office scope check and approval workflow remain intact.
create function private.attendance_v2_multi_office_sources(
 p_org uuid,p_employer uuid,p_worker uuid,p_day date
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 a record; d private.attendance_v2_manual_initial_submissions%rowtype;
 person record; office jsonb; selection jsonb; actual jsonb; rows_json jsonb:='[]';
 t timestamptz; n bigint; employment bigint; contract uuid; orgs uuid[]:='{}'; offices uuid[]:='{}';
begin
 if p_org is null or p_day is null or not pg_catalog.isfinite(p_day)
   or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=p_employer for share;
 if not found then return null;end if;
 t:=pg_catalog.clock_timestamp();
 if p_day >= (t at time zone 'Asia/Tokyo')::date then return null;end if;
 select x.version,x.entity_id into strict employment,contract
 from private.attendance_v2_identity_live_revisions(p_employer,p_worker,t) x
 where x.kind='employment' and x.staff_id=p_worker and x.effective_from<=p_day
   and (x.effective_until is null or x.effective_until>p_day);
 if exists(select from private.attendance_v2_nonwork_cases x join private.attendance_v2_nonwork_confirmations c using(case_id)
   where (x.employer_id,x.worker_id,x.work_date)=(p_employer,p_worker,p_day)
   and not exists(select from private.attendance_v2_nonwork_withdrawals w where w.case_id=x.case_id))
   or exists(select from private.attendance_v2_visit_duty_declarations v
     where (v.employer_id,v.worker_id,v.work_date)=(p_employer,p_worker,p_day)) then return null;end if;
 for a in select x.* from private.attendance_v2_identity_live_revisions(p_employer,p_worker,t) x
  where x.kind='assignment' and x.staff_id=p_worker and x.effective_from<=p_day
    and (x.effective_until is null or x.effective_until>p_day) order by x.organization_id,x.version
 loop
  if a.employment_contract_id is distinct from contract or a.organization_id=any(orgs) then return null;end if;
  select s.* into strict d from private.attendance_v2_manual_initial_submissions s
   join private.attendance_v2_office_controls c on (c.organization_id,c.state_version,c.mode)=(s.organization_id,s.mode_version,'formal')
   join public.staffs f on (f.organization_id,f.id,f.user_id)=(s.organization_id,s.legacy_staff_id,s.actor_id)
    and f.deleted_at is null and f.archived_at is null
   where (s.organization_id,s.employer_id,s.worker_id,s.work_date,s.legacy_staff_id)
    =(a.organization_id,p_employer,p_worker,p_day,a.legacy_staff_id) for share of c,f;
  if d.office_id=any(offices) or private.attendance_v2_ordinary_active_member(d.organization_id,d.actor_id,t) is not true then return null;end if;
  select * into strict person from private.attendance_v2_actual_source_person_day(d.organization_id,d.legacy_staff_id,d.actor_id,p_day,t);
  if (person.employer_id,person.worker_id,(person.version_pins->>'assignment')::bigint,(person.version_pins->>'employment')::bigint)
    is distinct from (p_employer,p_worker,a.version,employment)
    or d.person_pins-'authorizationDate' is distinct from person.version_pins-'authorizationDate' then return null;end if;
  office:=private.attendance_v2_office_source_scope(d.organization_id,p_employer,p_day,p_day+1);
  if (office->>'officeId',(office->>'bindingVersion')::bigint) is distinct from (d.office_id::text,d.office_binding_version) then return null;end if;
  selection:=private.resolve_attendance_v2_office_source_selection(d.organization_id,p_employer,d.office_id,p_day,p_day+1,d.mode_version);
  if (selection->>'status',selection->>'sourceSelection',(selection->>'selectionRevision')::bigint,(selection->>'headVersion')::bigint)
    is distinct from ('configured','manual',d.selection_revision,d.selection_head_version) then return null;end if;
  actual:=private.read_attendance_v2_approved_manual_day(d.organization_id,p_employer,d.office_id,p_worker,p_day,d.mode_version);
  if private.attendance_v2_month_close_work_day(p_day,actual,a.version,employment) is null
    or actual->'selectionRevision' is distinct from selection->'selectionRevision'
    or actual->'selectionHeadVersion' is distinct from selection->'headVersion' then return null;end if;
  rows_json:=rows_json||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object(
    'organization',d.organization_id,'office',d.office_id,'binding',d.office_binding_version,
    'mode',d.mode_version,'receipt',d.receipt_id,'actual',actual));
  orgs:=array_append(orgs,d.organization_id); offices:=array_append(offices,d.office_id);
 end loop;
 select count(*) into n from private.attendance_v2_manual_initial_submissions s
  where (s.employer_id,s.worker_id,s.work_date)=(p_employer,p_worker,p_day);
 if n<2 or n<>cardinality(orgs) or not (p_org=any(orgs)) then return null;end if;
 return rows_json;
exception when no_data_found or too_many_rows or data_exception then return null;
end$$;

create function private.attendance_v2_multi_office_seconds(p_day date,p_rows jsonb)
returns integer language plpgsql stable strict security invoker set search_path='' as $$
declare x jsonb; a jsonb; seconds integer; day_start bigint; seen uuid[]:='{}'; office uuid;
begin
 if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)<2 then return null;end if;
 day_start:=extract(epoch from p_day::timestamp at time zone 'Asia/Tokyo')::bigint;
 for x in select value from jsonb_array_elements(p_rows) loop
  a:=x->'actual'; office:=(x->>'office')::uuid;
  if office is null or office=any(seen) or (x->>'receipt')::uuid is null
   or private.attendance_v2_month_close_work_day(p_day,a,(a->>'assignmentVersion')::bigint,(a->>'employmentVersion')::bigint) is null
   or (a->>'approvalVersion')::bigint<=0 or (a->>'sourceRevision')::bigint<=0
   or private.attendance_v2_manual_initial_interval_seconds(p_day,a->'intervals') is distinct from (a->>'workedSeconds')::integer
   or (a->'intervals'->0->>'startSecond')::bigint<=day_start
   or (a->'intervals'->-1->>'endSecond')::bigint>=day_start+86400 then return null;end if;
  seen:=array_append(seen,office);
 end loop;
 with merged as (
   select range_agg(int8range((i->>'startSecond')::bigint,(i->>'endSecond')::bigint,'[)')) as spans
   from jsonb_array_elements(p_rows) r cross join lateral jsonb_array_elements(r->'actual'->'intervals') i
   where i->>'kind'='work'
 ) select sum(upper(s)-lower(s)) into seconds from merged cross join lateral unnest(spans) s;
 return seconds;
exception when data_exception then return null;
end$$;
revoke all on function private.attendance_v2_multi_office_sources(uuid,uuid,uuid,date),
 private.attendance_v2_multi_office_seconds(date,jsonb) from public,anon,authenticated,service_role,mcp_import;

-- A server-only writer can only append the exact current native read. The
-- terminal reader must additionally check the dedicated aggregate grant.
create function private.attendance_v2_refresh_multi_office_day(
 p_org uuid,p_employer uuid,p_worker uuid,p_day date,p_expected_version bigint,p_expected_sources jsonb
) returns bigint language plpgsql volatile security invoker set search_path='' as $$
declare head private.attendance_v2_multi_office_days%rowtype; current_rows jsonb; seconds integer; result bigint;
begin
 if p_expected_sources is null or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=p_employer for no key update;
 if not found then return null;end if;
 select * into head from private.attendance_v2_multi_office_days
  where (organization_id,employer_id,worker_id,work_date)=(p_org,p_employer,p_worker,p_day)
  order by version desc limit 1;
 current_rows:=private.attendance_v2_multi_office_sources(p_org,p_employer,p_worker,p_day);
 if current_rows is distinct from p_expected_sources then return null;end if;
 seconds:=private.attendance_v2_multi_office_seconds(p_day,current_rows);
 if seconds is null then return null;end if;
 if head.sources=current_rows and head.worked_seconds=seconds then return head.version;end if;
 if head.version is distinct from p_expected_version then return null;end if;
 insert into private.attendance_v2_multi_office_days(organization_id,employer_id,worker_id,work_date,previous_version,sources,worked_seconds)
 values(p_org,p_employer,p_worker,p_day,head.version,current_rows,seconds) returning version into result;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(p_org,auth.uid(),'attendance_v2.multi_office.append','attendance_v2_multi_office_day',result::text,'success');
 if current_rows is distinct from private.attendance_v2_multi_office_sources(p_org,p_employer,p_worker,p_day) then
  raise exception using errcode='40001',message='comparison changed';
 end if;
 return result;
end$$;

create function private.attendance_v2_current_multi_office_seconds(
 p_org uuid,p_employer uuid,p_worker uuid,p_day date,p_expected_version bigint
) returns integer language plpgsql volatile strict security invoker set search_path='' as $$
declare head private.attendance_v2_multi_office_days%rowtype;
begin
 perform 1 from private.attendance_v2_identity_employers where employer_id=p_employer for share;
 if not found then return null;end if;
 select * into head from private.attendance_v2_multi_office_days
 where (organization_id,employer_id,worker_id,work_date)=(p_org,p_employer,p_worker,p_day)
 order by version desc limit 1;
 if not found or head.version<>p_expected_version
    or head.sources is distinct from private.attendance_v2_multi_office_sources(p_org,p_employer,p_worker,p_day)
    or head.worked_seconds is distinct from private.attendance_v2_multi_office_seconds(p_day,head.sources) then return null;end if;
 return head.worked_seconds;
end$$;
revoke all on function private.attendance_v2_refresh_multi_office_day(uuid,uuid,uuid,date,bigint,jsonb),
 private.attendance_v2_current_multi_office_seconds(uuid,uuid,uuid,date,bigint) from public,anon,authenticated,service_role,mcp_import;
