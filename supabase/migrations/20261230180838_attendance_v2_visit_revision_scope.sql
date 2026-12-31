-- #290 Q13/15: the native V1 write stays unchanged. Bind the service
-- facts actually observed under #212 to the immutable #391 review.
-- No report text, report values, client name or staff name is replicated.
create table private.attendance_v2_visit_revision_links(
 declaration_id uuid not null references private.attendance_v2_visit_duty_reviews(declaration_id),
 fingerprint text not null check(fingerprint~'^[0-9a-f]{64}$'),
 original text not null check(original~'^[0-9a-f]{64}$'),
 material text not null check(material~'^[0-9a-f]{64}$'),
 organization_id uuid not null,legacy_staff_id uuid not null,work_date date not null,
 service_spans int8multirange not null, verified_by uuid not null,
 observed_at timestamptz not null default clock_timestamp(),
 primary key(declaration_id,fingerprint)
);
create unique index attendance_v2_visit_revision_root on private.attendance_v2_visit_revision_links(declaration_id)
 where original=fingerprint;
create index attendance_v2_visit_revision_native on private.attendance_v2_visit_revision_links
 (organization_id,legacy_staff_id,work_date,fingerprint);
create table private.attendance_v2_report_observations(
 revision_id uuid primary key references public.record_versions(id),
 organization_id uuid not null, report_id uuid not null,
 observed_at timestamptz not null default clock_timestamp(),
 changed boolean not null
);
create table private.attendance_v2_report_impacts(
 impact_id uuid primary key default gen_random_uuid(), revision_id uuid not null references private.attendance_v2_report_observations,
 organization_id uuid not null, legacy_staff_id uuid,worker_id uuid,employer_id uuid,office_id uuid,
 work_date date not null,previous boolean not null,current_assignment boolean not null,
 check(previous or current_assignment), unique nulls not distinct(revision_id,legacy_staff_id,work_date,employer_id,worker_id,office_id)
);
create index attendance_v2_report_impacts_by_day on private.attendance_v2_report_impacts(organization_id,worker_id,work_date);
do $$
declare t text;
begin
 foreach t in array array['attendance_v2_visit_revision_links','attendance_v2_report_observations','attendance_v2_report_impacts'] loop
   execute format('alter table private.%I enable row level security',t);
   execute format('alter table private.%I force row level security',t);
   execute format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',t);
   execute format('create trigger immutable_visit_revision before update or delete or truncate on private.%I
     for each statement execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end$$;

-- Rows of a full, versioned report save can be reordered or receive new
-- surrogate IDs. An actual participant/role, service, client or time change
-- is material. Do not infer a match from display names or raw billing data.
create function private.attendance_v2_report_shape(p jsonb)
returns jsonb language sql immutable strict security invoker set search_path='' as $$
 select case when jsonb_typeof(p->'report')='object' and jsonb_typeof(p->'report_actual_staffs')='array'
  then jsonb_build_object('id',p->'report'->'id','client',p->'report'->'client_id',
    'start',p->'report'->'start_at','end',p->'report'->'end_at',
    'service',p->'report'->'actual_service_type_id','date',p->'report'->'service_date',
    'people',coalesce((select jsonb_agg(distinct jsonb_build_array(x->'staff_id',x->'staff_role_id')
       order by jsonb_build_array(x->'staff_id',x->'staff_role_id'))
     from jsonb_array_elements(p->'report_actual_staffs') x),'[]'::jsonb))
 end
$$;
-- Preserve the raw evidence for every new independent check. A second
-- attestation may reuse the attendance pin only for the same duty and
-- exactly the same material projection after a fresh V1 approval.
alter function private.attendance_v2_visit_duty_native_meta(uuid,uuid,date,timestamptz)
 rename to attendance_v2_raw_visit_meta;
create function private.attendance_v2_visit_duty_native_meta(p_org uuid,p_legacy uuid,p_day date,p_at timestamptz)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare meta jsonb;base text;
begin
 meta:=private.attendance_v2_raw_visit_meta(p_org,p_legacy,p_day,p_at);
 select l.original into base from private.attendance_v2_visit_revision_links l
 join private.attendance_v2_visit_duty_declarations d using(declaration_id)
 where (l.organization_id,l.legacy_staff_id,l.work_date,l.fingerprint)=(p_org,p_legacy,p_day,meta->>'fingerprint')
  and l.observed_at<=p_at and l.original<>l.fingerprint
 order by d.revision desc limit 1;
 if found then return jsonb_set(meta,'{fingerprint}',to_jsonb(base));end if;
 return meta;
end$$;

-- A #212 observation is required before recording an equivalence. The
-- former service set is never inferred from today's rows.
create function private.attendance_v2_visit_revision_view(a jsonb,p_day date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
 d private.attendance_v2_visit_duty_declarations%rowtype;
 l private.attendance_v2_visit_revision_links%rowtype;
 source jsonb; meta jsonb; raw_pin text; first_pin text; shape text; legacy uuid;
 elapsed int8multirange; service int8multirange; keep int8multirange;
 old_seconds integer; candidate integer; t timestamptz:=clock_timestamp(); midnight bigint;
begin
 if a is null then return null;end if;
 d:=private.attendance_v2_visit_duty_head(a,p_day);
 if d.declaration_id is null or not private.attendance_v2_visit_duty_matches(d,a)
  or not exists(select from private.attendance_v2_visit_duty_reviews r where r.declaration_id=d.declaration_id
    and r.outcome='confirmed' and r.source_pin=d.source_pin and r.actor_id<>d.actor_id)
  then return null;end if;
 legacy:=(a->'scope'->>'legacyStaff')::uuid;
 source:=private.attendance_v2_visit_duty_source_snapshot(a,p_day,t);
 if source->>'status' is distinct from 'observed' then return null;end if;
 meta:=private.attendance_v2_raw_visit_meta(d.organization_id,legacy,p_day,t);
 raw_pin:=meta->>'fingerprint';
 if raw_pin is null or d.work_date<>p_day or d.organization_id<>(a->>'organization')::uuid then return null;end if;
 midnight:=extract(epoch from p_day::timestamp at time zone 'Asia/Tokyo')::bigint;
 select private.attendance_v2_month_close_hash(coalesce(jsonb_agg(private.attendance_v2_report_shape(v.snapshot)
   order by r->>'reportId'),'[]'::jsonb)),
   coalesce(range_agg(int8range((r->>'startSecond')::bigint,(r->>'endSecond')::bigint,'[)')),'{}'::int8multirange)
  into shape,service from jsonb_array_elements(meta->'refs') r
  join public.record_versions v on v.id=(r->>'sourceRevisionId')::uuid and v.organization_id=d.organization_id;
 select * into l from private.attendance_v2_visit_revision_links r where r.declaration_id=d.declaration_id and r.original=r.fingerprint;
 if l.declaration_id is null and d.source_pin is distinct from source->>'revisionPin' then return null;end if;
 select coalesce(range_agg(int8range(midnight+(x->>'startSecond')::bigint,midnight+(x->>'endSecond')::bigint,'[)')),
    '{}'::int8multirange) into elapsed from jsonb_array_elements(d.intervals) x where x->>'kind'='work';
 select coalesce(sum(upper(i)-lower(i)),0) into old_seconds from unnest(elapsed) i;
 if l.declaration_id is not null and l.material<>shape then
  -- Preserve separately declared internal work. If the old service was not
  -- covered by the approved interval, do not invent the missing part.
  if elapsed @> l.service_spans then
   keep:=(elapsed-l.service_spans)+service;
   select coalesce(sum(upper(i)-lower(i)),0) into candidate from unnest(keep) i;
  end if;
  return jsonb_build_object('state','review','approved',old_seconds,'provisional',candidate);
 end if;
 first_pin:=coalesce(l.original,raw_pin);
 insert into private.attendance_v2_visit_revision_links(declaration_id,fingerprint,original,material,
   organization_id,legacy_staff_id,work_date,service_spans,verified_by)
 values(d.declaration_id,raw_pin,first_pin,shape,d.organization_id,legacy,p_day,service,auth.uid())
 on conflict(declaration_id,fingerprint) do nothing;
 if found then
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
   values(d.organization_id,auth.uid(),case when first_pin=raw_pin then 'attendance_v2.visit.basis' else 'attendance_v2.visit.equivalent' end,
   'attendance_v2_visit_duty',d.declaration_id::text,auth.jwt()->>'session_id',gen_random_uuid()::text,'success');
 end if;
 return jsonb_build_object('state',case when first_pin=raw_pin then 'current' else 'equivalent' end,
   'approved',old_seconds,'provisional',old_seconds);
end$$;

-- Existing approved days can also be bound on the first authorized read,
-- only while their exact V1 pin is still current. No historical guessing.
create function private.attendance_v2_capture_visit_shape()
returns trigger language plpgsql security invoker set search_path='' as $$
declare a jsonb; work_day date;
begin
 select work_date into work_day from private.attendance_v2_visit_duty_declarations where declaration_id=new.declaration_id;
 if auth.uid()=new.actor_id and new.outcome='confirmed' then
  a:=private.attendance_v2_visit_duty_authority(new.organization_id,work_day,'attendance-visit-duty-confirm',new.confirm_grant_version,false);
  if a is not null then perform private.attendance_v2_visit_revision_view(a,work_day);end if;
 end if;
 return new;
end$$;
create trigger capture_certified_visit after insert on private.attendance_v2_visit_duty_reviews
 for each row execute function private.attendance_v2_capture_visit_shape();

create function public.read_attendance_v2_visit_revision(p_org uuid,p_day date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare a jsonb;result jsonb; origin jsonb; legacy uuid;
begin
 if p_org is null or not private.attendance_v2_privilege_lock_session() then return null;end if;
 a:=private.attendance_v2_visit_duty_own(p_org,p_day,'attendance-visit-duty-view-own',true);
 if a is null then return null;end if;
 legacy:=(a->'scope'->>'legacyStaff')::uuid;
 origin:=private.attendance_v2_raw_visit_meta(p_org,legacy,p_day,clock_timestamp());
 result:=private.attendance_v2_visit_revision_view(a,p_day);
 if result is null then return null;end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
 values(p_org,auth.uid(),'attendance_v2.visit.revision-read','attendance_v2_visit_duty',
   (private.attendance_v2_visit_duty_head(a,p_day)).declaration_id::text,auth.jwt()->>'session_id',gen_random_uuid()::text,'success');
 if a is distinct from private.attendance_v2_visit_duty_own(p_org,p_day,'attendance-visit-duty-view-own',false)
  or origin is distinct from private.attendance_v2_raw_visit_meta(p_org,legacy,p_day,clock_timestamp())
  or result is distinct from private.attendance_v2_visit_revision_view(a,p_day)
 then raise check_violation;end if;
 return result;
exception when integrity_constraint_violation or data_exception or serialization_failure or deadlock_detected then return null;
end$$;

-- Resolve a recorded assignment by identifier and effective date only.
-- No display name fallback. A name-only or missing assignment remains
-- unallocated and gets no pay/time estimate.
create function private.attendance_v2_visit_assignment_days(p_shape jsonb)
returns table (legacy uuid,work_day date)
language sql stable strict security invoker set search_path='' as $$
 with bounds as (
  select coalesce(((p_shape->>'start')::timestamptz at time zone 'Asia/Tokyo')::date,
    (p_shape->>'date')::date) as lo,
    (((p_shape->>'end')::timestamptz-interval '1 microsecond') at time zone 'Asia/Tokyo')::date as hi
 )
 select distinct (x->>0)::uuid,lo+i
 from bounds cross join lateral generate_series(0,greatest(0,hi-lo)) i
 left join lateral jsonb_array_elements(p_shape->'people') x on true
 where lo is not null and coalesce(hi-lo,0) between -1 and 31
$$;

-- #455's regular reconciliation follows the append-only V1 version stream,
-- including the previous staff/date even when they have left the report.
-- It records exact keys, never a maximum version/time as a commit watermark.
create function private.attendance_v2_sync_report_changes(p_org uuid,p_limit int)
returns integer language plpgsql volatile security invoker set search_path='' as $$
declare v record; scope record; prior jsonb; next_shape jsonb; old_report jsonb;
 old_deleted boolean; impact uuid; seen int:=0;
begin
 if p_org is null or p_limit is null or p_limit not between 1 and 500
   or current_setting('transaction_isolation')<>'read committed' then return null;end if;
 perform 1 from private.attendance_v2_office_controls c where c.organization_id=p_org and c.mode='formal' for share;
 if not found then return null;end if;
 for v in
  select x.id,x.resource_id,x.version_number,private.attendance_v2_report_shape(x.snapshot) as shape,
    coalesce(x.snapshot->'report'->>'deleted_at',x.snapshot->>'deleted_at') is not null as deleted
  from public.record_versions x where x.organization_id=p_org and x.resource_type='report'
   and not exists(select from private.attendance_v2_report_observations y where y.revision_id=x.id)
  order by x.created_at,x.id limit p_limit
 loop
  select private.attendance_v2_report_shape(s.snapshot) into old_report
   from public.record_versions s where s.resource_type='report' and s.organization_id=p_org and s.resource_id=v.resource_id
   and s.version_number<v.version_number and s.snapshot?'report'
   order by s.version_number desc limit 1;
  select coalesce(s.snapshot->'report'->>'deleted_at',s.snapshot->>'deleted_at') is not null into old_deleted
   from public.record_versions s where s.resource_type='report' and s.organization_id=p_org and s.resource_id=v.resource_id
    and s.version_number<v.version_number order by s.version_number desc limit 1;
  prior:=case when old_deleted then null else old_report end;
  next_shape:=case when v.deleted then null else coalesce(v.shape,old_report) end;
  insert into private.attendance_v2_report_observations(revision_id,organization_id,report_id,changed)
   values(v.id,p_org,v.resource_id,prior is distinct from next_shape) on conflict do nothing;
  if not found then continue;end if;
  seen:=seen+1;
  if prior is not distinct from next_shape then continue;end if;
  for scope in
   with affected as (
    select legacy,work_day,bool_or(was) previously,bool_or(not was) currently from (
     select *,true was from private.attendance_v2_visit_assignment_days(prior)
     union all select *,false from private.attendance_v2_visit_assignment_days(next_shape)
    ) s group by legacy,work_day
   )
   select distinct f.*,b.employer_id,b.staff_id,b.office_id
   from affected f
   left join lateral (
    select distinct bb.employer_id,bb.staff_id,bb.office_id
    from private.attendance_v2_identity_revisions a join private.attendance_v2_privilege_bindings bb
     on (bb.organization_id,bb.employer_id,bb.staff_id,bb.assignment_version)=(p_org,a.employer_id,a.staff_id,a.version)
    where a.organization_id=p_org and a.kind='assignment' and a.legacy_staff_id=f.legacy and a.state='approved'
     and a.effective_from<=f.work_day and (a.effective_until is null or f.work_day<a.effective_until)
     and bb.binding_kind='worker' and bb.valid_from<=f.work_day and bb.valid_until>f.work_day
   ) b on true
  loop
   insert into private.attendance_v2_report_impacts(revision_id,organization_id,legacy_staff_id,worker_id,employer_id,
    office_id,work_date,previous,current_assignment)
   values(v.id,p_org,scope.legacy,scope.staff_id,scope.employer_id,scope.office_id,scope.work_day,scope.previously,scope.currently)
   on conflict do nothing returning impact_id into impact;
   if impact is not null and scope.staff_id is not null then
    perform private.attendance_v2_capture_dependency_change('actual','visit-report:'||impact::text,p_org,
      scope.employer_id,scope.office_id,scope.staff_id,scope.work_day,scope.work_day+1,'time');
   end if;
  end loop;
 end loop;
 return seen;
end$$;

alter function private.attendance_v2_recalc_sweep(uuid,uuid,integer) rename to attendance_v2_recalc_sealed_cases;
create function private.attendance_v2_recalc_sweep(p_org uuid,p_after uuid,p_size integer)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
begin
 if p_size between 1 and 20 then perform private.attendance_v2_sync_report_changes(p_org,p_size*20);end if;
 return private.attendance_v2_recalc_sealed_cases(p_org,p_after,p_size);
end$$;
revoke all on function private.attendance_v2_visit_assignment_days(jsonb),private.attendance_v2_sync_report_changes(uuid,integer),
 private.attendance_v2_recalc_sweep(uuid,uuid,integer),private.attendance_v2_recalc_sealed_cases(uuid,uuid,integer)
from public,anon,authenticated,service_role,mcp_import;

revoke all on function private.attendance_v2_report_shape(jsonb),
 private.attendance_v2_raw_visit_meta(uuid,uuid,date,timestamptz),
 private.attendance_v2_visit_duty_native_meta(uuid,uuid,date,timestamptz),
 private.attendance_v2_visit_revision_view(jsonb,date),private.attendance_v2_capture_visit_shape(),
 public.read_attendance_v2_visit_revision(uuid,date) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_visit_revision(uuid,date) to authenticated;
