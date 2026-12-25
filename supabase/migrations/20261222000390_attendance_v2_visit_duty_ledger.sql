-- #288/#289: V2-only employee whole-duty declaration and separate employer
-- confirmation grounded in existing approved service records. No V1 input,
-- report mutation, new V1 grants or implicit employment/payroll decision.
create table private.attendance_v2_visit_duty_declarations (
 revision bigint primary key default pg_catalog.nextval('private.attendance_v2_gate_version'::regclass),
 declaration_id uuid not null unique default pg_catalog.gen_random_uuid(),request_id uuid not null,
 organization_id uuid not null,employer_id uuid not null,office_id uuid not null,worker_id uuid not null,
 subject_person_id uuid not null,actor_id uuid not null,work_date date not null,
 mode_version bigint not null,assignment_version bigint not null,employment_version bigint not null,
 binding_version bigint not null,view_grant_version bigint not null,submit_grant_version bigint not null,evidence_pins jsonb not null,
 source_pin text not null check(source_pin~'^[0-9a-f]{64}$'),source_observed boolean not null,
 previous_id uuid unique references private.attendance_v2_visit_duty_declarations(declaration_id),
 duty_kind text not null check(duty_kind in ('work','no-work')),
 intervals jsonb not null check(pg_catalog.jsonb_typeof(intervals)='array'),
 complete boolean not null,revision_reason text not null check(revision_reason in ('initial','correction')),
 recorded_at timestamptz not null,unique(organization_id,actor_id,request_id),
 check((previous_id is null)=(revision_reason='initial')),check(view_grant_version<>submit_grant_version)
);
create unique index attendance_v2_visit_duty_root on private.attendance_v2_visit_duty_declarations(organization_id,employer_id,office_id,worker_id,work_date) where previous_id is null;
create index attendance_v2_visit_duty_head on private.attendance_v2_visit_duty_declarations(organization_id,employer_id,office_id,worker_id,work_date,revision desc);
create table private.attendance_v2_visit_duty_reviews (
 declaration_id uuid primary key references private.attendance_v2_visit_duty_declarations(declaration_id),
 review_id uuid not null unique default pg_catalog.gen_random_uuid(),
 revision bigint not null unique default pg_catalog.nextval('private.attendance_v2_gate_version'::regclass),
 request_id uuid not null,organization_id uuid not null,actor_id uuid not null,reviewer_person_id uuid not null,
 confirm_grant_version bigint not null,evidence_pins jsonb not null,
 source_pin text not null check(source_pin~'^[0-9a-f]{64}$'),
 outcome text not null check(outcome in ('confirmed','returned')),
 reason text check(reason in ('incomplete','source-changed','classification-unclear')),
 recorded_at timestamptz not null,unique(organization_id,actor_id,request_id),
 check((outcome='returned')=(reason is not null))
);
do $$declare t text;begin
 foreach t in array array['attendance_v2_visit_duty_declarations','attendance_v2_visit_duty_reviews'] loop
  execute pg_catalog.format('alter table private.%I enable row level security',t);
  execute pg_catalog.format('alter table private.%I force row level security',t);
  execute pg_catalog.format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',t);
  execute pg_catalog.format('create trigger immutable_visit_duty before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end$$;

-- Preserve human-declared gaps, conflicting intervals and incomplete coverage
-- as pending only. Exactly four keys; seconds relative to this JST day.
create function private.attendance_v2_visit_duty_payload(p_kind text,p_intervals jsonb,p_complete boolean)
returns jsonb language plpgsql immutable security invoker set search_path='' as $$
declare x jsonb; k text; category text; s integer;e integer;normalized jsonb;
begin
 if p_kind is null or p_kind not in ('work','no-work') or p_complete is null
  or pg_catalog.jsonb_typeof(p_intervals) is distinct from 'array' or pg_catalog.jsonb_array_length(p_intervals)>32 then return null;end if;
 if p_kind='no-work' then
  if pg_catalog.jsonb_array_length(p_intervals)<>0 then return null;end if;
  return pg_catalog.jsonb_build_object('kind',p_kind,'intervals','[]'::jsonb,'complete',p_complete);
 end if;
 if pg_catalog.jsonb_array_length(p_intervals)=0 then return null;end if;
 for x in select value from pg_catalog.jsonb_array_elements(p_intervals) loop
  if pg_catalog.jsonb_typeof(x) is distinct from 'object' or (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(x))<>4
   or not (x ?& array['kind','category','startSecond','endSecond'])
   or pg_catalog.jsonb_typeof(x->'kind') is distinct from 'string' or pg_catalog.jsonb_typeof(x->'category') is distinct from 'string'
   or pg_catalog.jsonb_typeof(x->'startSecond') is distinct from 'number' or pg_catalog.jsonb_typeof(x->'endSecond') is distinct from 'number'
   or x->>'startSecond' !~ '^[0-9]{1,5}$' or x->>'endSecond' !~ '^[0-9]{1,5}$' then return null;end if;
  k:=x->>'kind';category:=x->>'category';s:=(x->>'startSecond')::integer;e:=(x->>'endSecond')::integer;
  if k not in ('work','break') or (k='break') is distinct from (category='break')
   or category not in ('service','internal','travel','training','preparation','waiting','other','break')
   or s<0 or e>86400 or e<=s then return null;end if;
 end loop;
 select pg_catalog.jsonb_agg(value order by (value->>'startSecond')::integer,(value->>'endSecond')::integer,value->>'kind',value->>'category')
  into normalized from pg_catalog.jsonb_array_elements(p_intervals);
 return pg_catalog.jsonb_build_object('kind',p_kind,'intervals',normalized,'complete',p_complete);
exception when data_exception then return null;
end$$;

-- Approval of a whole human-declared duty requires an exact completed
-- envelope. Gaps/overlap, midnight-continuity uncertainty, or unverified
-- visits are never silently transformed to work, breaks or zero.
create function private.attendance_v2_visit_duty_eligible(p_payload jsonb,p_source jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare x jsonb;s integer;e integer;last_end integer;last_kind text;
 works int4multirange;services int4multirange;visits int4multirange; first boolean:=true;
begin
 if p_payload is null or p_source is null or p_payload->>'complete' is distinct from 'true'
  or p_source->>'status' is distinct from 'observed' or pg_catalog.jsonb_typeof(p_source->'intervals') is distinct from 'array'
  or pg_catalog.jsonb_array_length(p_source->'intervals')>64 then return false;end if;
 if p_payload->>'kind'='no-work' then return pg_catalog.jsonb_array_length(p_source->'intervals')=0 and pg_catalog.jsonb_array_length(p_payload->'intervals')=0;end if;
 if p_payload->>'kind' is distinct from 'work' then return false;end if;
 for x in select value from pg_catalog.jsonb_array_elements(p_payload->'intervals') loop
  s:=(x->>'startSecond')::integer;e:=(x->>'endSecond')::integer;
  if first then if s<=0 or x->>'kind' is distinct from 'work' then return false;end if;first:=false;
  elsif s is distinct from last_end then return false;end if;
  last_end:=e;last_kind:=x->>'kind';
 end loop;
 if first or last_end>=86400 or last_kind is distinct from 'work' then return false;end if;
 select coalesce(pg_catalog.range_agg(pg_catalog.int4range((v->>'startSecond')::integer,(v->>'endSecond')::integer,'[)')) filter(where v->>'kind'='work'),'{}'::int4multirange),
  coalesce(pg_catalog.range_agg(pg_catalog.int4range((v->>'startSecond')::integer,(v->>'endSecond')::integer,'[)')) filter(where v->>'category'='service'),'{}'::int4multirange)
 into works,services from pg_catalog.jsonb_array_elements(p_payload->'intervals') v;
 select coalesce(pg_catalog.range_agg(pg_catalog.int4range((v->>'startSecond')::integer,(v->>'endSecond')::integer,'[)')),'{}'::int4multirange)
  into visits from pg_catalog.jsonb_array_elements(p_source->'intervals') v;
 -- Preserve exact V1 visits separately, including overlapping work. All
 -- visits must be inside explicit work, and any explicitly labeled service
 -- time must have a V1 source. Actual concurrent tasks are not duplicated.
 return visits <@ works and services <@ visits;
exception when data_exception then return false;
end$$;

-- Private no-disclosure freshness oracle. Only a caller already proving
-- full canonical employer/worker/day and exact V2 purpose uses this. It
-- hashes the precise minimal native report/version/staff fields validated
-- by #212, including latest (not latest matching) revision and approval.
-- Never expose the report IDs/count, client IDs, hidden content or hash of
-- inaccessible rows to a browser. No V1 locks/writes or additional RLS.
create function private.attendance_v2_visit_duty_native_meta(p_org uuid,p_legacy uuid,p_day date,p_at timestamptz)
returns jsonb language sql stable security invoker set search_path='' as $$
 with bounds as(select p_day::timestamp at time zone 'Asia/Tokyo' first_at,(p_day+1)::timestamp at time zone 'Asia/Tokyo' stop_at),
 records as materialized (
  select r.id,r.client_id,r.start_at,r.end_at,r.service_date,r.status,r.approved_by,r.approved_at,r.current_version,r.current_revision_id
  from bounds t join public.report_actual_staffs a on a.staff_id=p_legacy
  join public.reports r on r.id=a.report_id and r.deleted_at is null
  join public.clients c on c.id=r.client_id and c.organization_id=p_org and c.deleted_at is null
  where (r.start_at<t.stop_at and r.end_at>t.first_at)
   or (r.service_date=p_day and (r.start_at is null or r.end_at is null or r.start_at>=r.end_at))
  group by r.id order by r.id limit 65
 ), evidence as materialized (
  select r.id,r.start_at,r.end_at,
   pg_catalog.jsonb_build_object('record',pg_catalog.to_jsonb(r),'sourceVersion',pg_catalog.jsonb_build_array(s.id,s.version_number,s.actor_id,s.created_at,s.organization_id,
     pg_catalog.jsonb_build_object('id',s.snapshot->'report'->'id','client_id',s.snapshot->'report'->'client_id','status',s.snapshot->'report'->'status',
      'start_at',s.snapshot->'report'->'start_at','end_at',s.snapshot->'report'->'end_at'),
     (select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(x->>'id',x->>'staff_id',x->>'report_id',x->>'staff_role_id') order by x->>'id')
       from pg_catalog.jsonb_array_elements(case when pg_catalog.jsonb_typeof(s.snapshot->'report_actual_staffs')='array' then s.snapshot->'report_actual_staffs' else '[]'::jsonb end) x)),
    'latest',pg_catalog.jsonb_build_array(v.id,v.version_number,v.actor_id,v.created_at,v.organization_id,
     pg_catalog.jsonb_build_object('id',v.snapshot->'id','client_id',v.snapshot->'client_id','status',v.snapshot->'status','approved_by',v.snapshot->'approved_by',
      'approved_at',v.snapshot->'approved_at','start_at',v.snapshot->'start_at','end_at',v.snapshot->'end_at',
      'nested',v.snapshot ?| array['report','report_actual_staffs','report_values'])),
    'staff',(select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_array(x.id,x.staff_id,x.report_id,x.staff_role_id) order by x.id)
       from public.report_actual_staffs x where x.report_id=r.id)) pin,
   s.id source_revision,v.id approval_revision
  from records r left join public.record_versions s on (s.id,s.organization_id,s.resource_type,s.resource_id,s.version_number)=(r.current_revision_id,p_org,'report',r.id,r.current_version) and s.created_at<=p_at
  left join lateral (select x.* from public.record_versions x where (x.resource_type,x.resource_id)=('report',r.id) order by x.version_number desc limit 1) v on v.created_at<=p_at
 )
 select case when pg_catalog.count(*)>64 then null else pg_catalog.jsonb_build_object(
  'fingerprint',private.attendance_v2_month_close_hash(coalesce(pg_catalog.jsonb_agg(pin order by id),'[]'::jsonb)),
  'refs',coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('reportId',id,'sourceRevisionId',source_revision,'approvalBearingRevisionId',approval_revision,
   'startSecond',extract(epoch from start_at)::bigint,'endSecond',extract(epoch from end_at)::bigint) order by id),'[]'::jsonb)) end
 from evidence
$$;

create function private.attendance_v2_visit_duty_source_pin(p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_mode bigint,p_day date,p_scope jsonb,p_status text,p_facts jsonb)
returns text language sql immutable strict security invoker set search_path='' as $$
 select private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_object('organization',p_org,'employer',p_employer,'office',p_office,'worker',p_worker,'mode',p_mode,
  'scope',p_scope,'workDate',p_day,'status',p_status,'facts',p_facts))
$$;

-- Scoped browser projection only. Reuse #212 exact V1 read/access and
-- source/independent approval checks. A private metadata equality against
-- ALL candidate rows proves completeness without exposing hidden rows.
-- Partial pin uses visible approved facts only + generic status; it is
-- never hashed from hidden rows and cannot be independently confirmed.
create function private.attendance_v2_visit_duty_source_snapshot(p_auth jsonb,p_day date,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare native jsonb;meta jsonb;approved jsonb; intervals jsonb;observed boolean:=false;first_second bigint;stop_second bigint;
 scope_pin jsonb;revision_pin text;v_status text;
begin
 if p_auth is null then return null;end if;
 scope_pin:=p_auth->'scope';
 if scope_pin->'selection'->>'sourceSelection' is distinct from 'care_records' then return null;end if;
 first_second:=extract(epoch from p_day::timestamp at time zone 'Asia/Tokyo')::bigint;stop_second:=first_second+86400;
 native:=private.attendance_v2_read_v1_service_source_day((p_auth->>'organization')::uuid,(scope_pin->>'legacyStaff')::uuid,p_day,p_at);
 approved:=coalesce(native->'visits','[]'::jsonb);
 meta:=private.attendance_v2_visit_duty_native_meta((p_auth->>'organization')::uuid,(scope_pin->>'legacyStaff')::uuid,p_day,p_at);
 if native is not null and native->>'holdsVisitEvidence'='false' and meta is not null and approved=meta->'refs'
  and not exists(select 1 from pg_catalog.jsonb_array_elements(approved) x(v)
   where (x.v->>'startSecond')::bigint<first_second or (x.v->>'endSecond')::bigint>stop_second) then observed:=true;end if;
 select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('startSecond',greatest((v->>'startSecond')::bigint,first_second)-first_second,
   'endSecond',least((v->>'endSecond')::bigint,stop_second)-first_second) order by (v->>'startSecond')::bigint,(v->>'endSecond')::bigint),'[]'::jsonb)
 into intervals from pg_catalog.jsonb_array_elements(approved) v
 where (v->>'startSecond')::bigint<stop_second and (v->>'endSecond')::bigint>first_second;
 v_status:=case when observed then 'observed' else 'partial' end;
 revision_pin:=private.attendance_v2_visit_duty_source_pin((p_auth->>'organization')::uuid,(p_auth->>'employer')::uuid,(p_auth->>'office')::uuid,(p_auth->>'worker')::uuid,
  (p_auth->>'mode')::bigint,p_day,scope_pin,v_status,case when observed then meta->'fingerprint' else approved end);
 return pg_catalog.jsonb_build_object('status',v_status,'revisionPin',revision_pin,'intervals',intervals);
exception when data_exception then return null;
end$$;
revoke all on function private.attendance_v2_visit_duty_payload(text,jsonb,boolean),private.attendance_v2_visit_duty_eligible(jsonb,jsonb),
 private.attendance_v2_visit_duty_native_meta(uuid,uuid,date,timestamptz),private.attendance_v2_visit_duty_source_pin(uuid,uuid,uuid,uuid,bigint,date,jsonb,text,jsonb),private.attendance_v2_visit_duty_source_snapshot(jsonb,date,timestamptz)
 from public,anon,authenticated,service_role,mcp_import;
