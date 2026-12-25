-- #572 / #281 §11 Q37: employer-local evidence only, not legal aggregation.
-- No outside employer identifier, lookup, import, compensation, or V1 writes.
-- Prerequisite: 00330–00332 authoritative worker binding and distinct #233
-- governance operations. Existing view/submit/approve grants are not aliases.
create table private.attendance_v2_external_work_declarations (
  revision bigint generated always as identity primary key,
  declaration_id uuid not null unique default pg_catalog.gen_random_uuid(),
  request_id uuid not null,
  organization_id uuid not null,
  employer_id uuid not null,
  office_id uuid not null,
  worker_id uuid not null,
  subject_person_id uuid not null,
  actor_id uuid not null,
  work_date date not null,
  mode_version bigint not null,
  assignment_version bigint not null,
  employment_version bigint not null,
  evidence_pins jsonb not null,
  submit_grant_version bigint not null,
  previous_id uuid unique references private.attendance_v2_external_work_declarations(declaration_id),
  declaration_kind text not null check(declaration_kind in ('intervals','no-external-work')),
  intervals jsonb not null check(pg_catalog.jsonb_typeof(intervals)='array'),
  revision_reason text not null check(revision_reason in ('initial','time','contract-order','scheduled-status','coverage')),
  recorded_at timestamptz not null,
  unique(organization_id,actor_id,request_id),
  check((previous_id is null)=(revision_reason='initial'))
);
create unique index attendance_v2_external_work_day_root
  on private.attendance_v2_external_work_declarations(organization_id,employer_id,office_id,worker_id,work_date)
  where previous_id is null;
create index attendance_v2_external_work_day_head
  on private.attendance_v2_external_work_declarations(organization_id,employer_id,office_id,worker_id,work_date,revision desc);
create table private.attendance_v2_external_work_reviews (
  declaration_id uuid primary key references private.attendance_v2_external_work_declarations(declaration_id),
  review_id uuid not null unique default pg_catalog.gen_random_uuid(),
  request_id uuid not null,
  organization_id uuid not null,
  actor_id uuid not null,
  reviewer_person_id uuid not null,
  confirm_grant_version bigint not null,
  evidence_pins jsonb not null,
  outcome text not null check(outcome in ('confirmed','returned')),
  reason text check(reason in ('details-incomplete','overlap','source-unclear')),
  recorded_at timestamptz not null,
  unique(organization_id,actor_id,request_id),
  check((outcome='returned')=(reason is not null))
);
do $$declare t text;begin
 foreach t in array array['attendance_v2_external_work_declarations','attendance_v2_external_work_reviews'] loop
  execute pg_catalog.format('alter table private.%I enable row level security',t);
  execute pg_catalog.format('alter table private.%I force row level security',t);
  execute pg_catalog.format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',t);
  execute pg_catalog.format('create trigger immutable_external_work before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end$$;
revoke all on sequence private.attendance_v2_external_work_declarations_revision_seq from public,anon,authenticated,service_role,mcp_import;

-- No free text or extra fields. Whole JST days in half-open integer seconds.
-- Ambiguous order/type/overlap are faithfully retained in a pending statement
-- but are never accepted as confirmed evidence.
create function private.attendance_v2_external_work_payload(p_kind text,p_rows jsonb)
returns jsonb language plpgsql immutable security invoker set search_path='' as $$
declare row jsonb; start_sec integer; end_sec integer; last_end integer:=0;
 normalized jsonb:='[]'::jsonb; complete boolean:=true; overlap boolean:=false;
begin
 if p_kind not in ('intervals','no-external-work') or p_kind is null
  or pg_catalog.jsonb_typeof(p_rows) is distinct from 'array'
  or pg_catalog.jsonb_array_length(p_rows)>32 then return null;end if;
 if p_kind='no-external-work' then
  if pg_catalog.jsonb_array_length(p_rows)<>0 then return null;end if;
  return '{"intervals":[],"complete":true,"overlap":false}'::jsonb;
 end if;
 if pg_catalog.jsonb_array_length(p_rows)=0 then return null;end if;
 for row in select value from pg_catalog.jsonb_array_elements(p_rows) loop
  if pg_catalog.jsonb_typeof(row) is distinct from 'object' or
   (select pg_catalog.count(*) from pg_catalog.jsonb_object_keys(row))<>4
   or not (row ?& array['startSecond','endSecond','contractOrder','scheduledStatus'])
   or pg_catalog.jsonb_typeof(row->'startSecond') is distinct from 'number'
   or pg_catalog.jsonb_typeof(row->'endSecond') is distinct from 'number'
   or (row->>'startSecond')!~'^[0-9]{1,5}$' or (row->>'endSecond')!~'^[0-9]{1,5}$'
   or pg_catalog.jsonb_typeof(row->'contractOrder') is distinct from 'string'
   or pg_catalog.jsonb_typeof(row->'scheduledStatus') is distinct from 'string'
   or row->>'contractOrder' not in ('earlier','later','unknown')
   or row->>'scheduledStatus' not in ('scheduled','unscheduled','unknown')
  then return null;end if;
  start_sec:=(row->>'startSecond')::integer;end_sec:=(row->>'endSecond')::integer;
  if start_sec<0 or end_sec>86400 or end_sec<=start_sec then return null;end if;
  if row->>'contractOrder'='unknown' or row->>'scheduledStatus'='unknown' then complete:=false;end if;
 end loop;
 for row in select value from pg_catalog.jsonb_array_elements(p_rows)
  order by (value->>'startSecond')::integer,(value->>'endSecond')::integer,
    value->>'contractOrder',value->>'scheduledStatus'
 loop
  start_sec:=(row->>'startSecond')::integer;end_sec:=(row->>'endSecond')::integer;
  if start_sec<last_end then overlap:=true;complete:=false;end if;
  last_end:=greatest(last_end,end_sec);normalized:=normalized||pg_catalog.jsonb_build_array(row);
 end loop;
 return pg_catalog.jsonb_build_object('intervals',normalized,'complete',complete,'overlap',overlap);
end$$;

-- A specific, independently issued #233 operation. Candidate identifiers are
-- never accepted as permission. Check the currently selected workspace, both
-- actual canonical people and approved assignment/employment covering the day
-- and now. For writes, the employer lock serializes the entire head transition.
create function private.attendance_v2_external_work_authority(
 p_org uuid,p_day date,p_operation text,p_grant bigint,p_writer boolean
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare t timestamptz:=pg_catalog.clock_timestamp(); today date:=(t at time zone 'Asia/Tokyo')::date;
 g private.attendance_v2_privilege_events%rowtype; b private.attendance_v2_privilege_bindings%rowtype;
 issuer private.attendance_v2_privilege_events%rowtype;
 target record; legacy uuid; subject_actor uuid; v_relation text; proof jsonb; verdict jsonb; locked_members integer; expected_members integer;
begin
 v_relation:=case when p_operation in ('attendance-external-work-submit-own','attendance-external-work-view-own') then 'own'
   when p_operation in ('attendance-external-work-confirm','attendance-external-work-view-confirmed') then 'other' end;
 if v_relation is null or auth.uid() is null or auth.role() is distinct from 'authenticated'
   or auth.jwt()->>'client_id' is not null or pg_catalog.current_setting('transaction_isolation')<>'read committed'
   or p_org is null or p_day is null or p_day not between date '1000-01-01' and least(today-1,date '9999-11-30')
   or not private.attendance_v2_manual_initial_session_at(t) then return null;end if;
 select e.* into g from private.attendance_v2_privilege_events e
 where (e.organization_id,e.holder_actor_id,e.version,e.operation,e.relation,e.kind)=(p_org,auth.uid(),p_grant,p_operation,v_relation,'grant')
   and e.active and p_day>=e.scope_from and p_day<e.scope_until
   and today>=e.valid_from and today<e.valid_until
   and not exists(select 1 from private.attendance_v2_privilege_events n where n.replaces_version=e.version);
 if not found then return null;end if;
 -- Exactly one current grant for this actor/purpose on this date. Own
 -- is unique across the selected workspace; other is unique per employer
 -- and subject. A caller cannot choose among competing grant versions.
 if (select count(*) from private.attendance_v2_privilege_events e where
   (e.organization_id,e.holder_actor_id,e.operation,e.relation,e.kind)=(p_org,auth.uid(),p_operation,v_relation,'grant')
   and (v_relation='own' or (e.employer_id,e.subject_person_id)=(g.employer_id,g.subject_person_id))
   and e.scope_from<=p_day and e.scope_until>p_day
   and (private.attendance_v2_privilege_current_event(e.version,t)).version=e.version)<>1 then return null;end if;
 if p_writer then
  perform 1 from private.attendance_v2_identity_employers x where x.employer_id=g.employer_id for no key update;
 else
  perform 1 from private.attendance_v2_identity_employers x where x.employer_id=g.employer_id for share;
 end if;
 if not found then return null;end if;
 select x.* into b from private.attendance_v2_privilege_bindings x where
  (x.organization_id,x.employer_id,x.version,x.binding_kind)=(p_org,g.employer_id,g.binding_version,'worker');
 if not found then return null;end if;
 perform 1 from private.attendance_v2_identity_staff x where (x.employer_id,x.staff_id)=(g.employer_id,b.staff_id)
  and x.person_id=g.subject_person_id for share;
 if not found then return null;end if;
 proof:=private.attendance_v2_privilege_read_candidate(p_org,g.employer_id,g.version,b.version,p_operation,v_relation,p_day,p_day+1,g.mode_version,today);
 if proof is null or (proof->>'designationVersion')::bigint is distinct from g.basis_version
  or not coalesce(private.attendance_v2_ordinary_grant_provenance(g.version,pg_catalog.clock_timestamp()),false)
  or not coalesce(private.attendance_v2_independent_worker_binding_current(b.version,pg_catalog.clock_timestamp()),false)
 then return null;end if;
 perform 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null for share;
 if not found then return null;end if;
 select x.legacy_staff_id into legacy from private.attendance_v2_identity_revisions x where
  (x.version,x.organization_id,x.employer_id,x.staff_id,x.kind)=(b.assignment_version,p_org,g.employer_id,b.staff_id,'assignment');
 if legacy is null then return null;end if;
 select s.user_id into subject_actor from public.staffs s
 join public.organizations z on z.id=s.organization_id and z.deleted_at is null
 join public.organization_members m on (m.organization_id,m.user_id)=(s.organization_id,s.user_id)
 where (s.id,s.organization_id)=(legacy,p_org) and s.deleted_at is null and s.archived_at is null for share of s,z,m;
 if subject_actor is null or (v_relation='own') is distinct from (subject_actor=auth.uid()) then return null;end if;
 issuer:=private.attendance_v2_privilege_current_event(g.basis_version,pg_catalog.clock_timestamp());
 if issuer.holder_actor_id is null then return null;end if;
 -- Keep all relevant active memberships and direct issuer/actor Auth
 -- records stable until the last projection check. No raw membership
 -- data is returned. The employer/worker/session locks were taken first.
 select count(distinct q.actor_id) into expected_members from unnest(array[subject_actor,auth.uid(),issuer.holder_actor_id]) q(actor_id);
 perform 1 from public.organization_members m where m.organization_id=p_org
  and m.user_id in (subject_actor,auth.uid(),issuer.holder_actor_id) order by m.user_id for share;
 get diagnostics locked_members=row_count;
 if locked_members<>expected_members then return null;end if;
 perform 1 from auth.users u where u.id in (subject_actor,auth.uid(),issuer.holder_actor_id) order by u.id for share;
 get diagnostics locked_members=row_count;
 if locked_members<>expected_members then return null;end if;
 t:=pg_catalog.clock_timestamp();
 select * into target from private.attendance_v2_actual_source_person_day(p_org,legacy,subject_actor,p_day,t);
 if not found or (target.employer_id,target.worker_id,(target.version_pins->>'assignment')::bigint,
   (target.version_pins->>'employment')::bigint) is distinct from (g.employer_id,b.staff_id,b.assignment_version,b.employment_version)
 then return null;end if;
 issuer:=private.attendance_v2_privilege_current_event(g.basis_version,t);
 if (private.attendance_v2_office_grant_issuer(p_org,b.office_id,issuer.holder_actor_id,t)).version is distinct from g.basis_version
   or (t at time zone 'Asia/Tokyo')::date is distinct from today
   or not private.attendance_v2_manual_initial_session_at(t)
   or not private.attendance_v2_ordinary_active_member(p_org,auth.uid(),t)
   or not private.attendance_v2_ordinary_active_member(p_org,subject_actor,t)
   or not private.attendance_v2_ordinary_active_member(p_org,issuer.holder_actor_id,t)
   or (select count(*) from private.attendance_v2_privilege_events e where
     (e.organization_id,e.holder_actor_id,e.operation,e.relation,e.kind)=(p_org,auth.uid(),p_operation,v_relation,'grant')
      and (v_relation='own' or (e.employer_id,e.subject_person_id)=(g.employer_id,g.subject_person_id))
      and e.scope_from<=p_day and e.scope_until>p_day
      and (private.attendance_v2_privilege_current_event(e.version,t)).version=e.version)<>1
   or not coalesce(private.attendance_v2_ordinary_grant_provenance(g.version,t),false)
   or not coalesce(private.attendance_v2_independent_worker_binding_current(b.version,t),false)
   or private.attendance_v2_privilege_read_candidate(p_org,g.employer_id,g.version,b.version,p_operation,v_relation,p_day,p_day+1,g.mode_version,today)
     is distinct from proof then return null;end if;
 verdict:=pg_catalog.jsonb_build_object('organization',p_org,'employer',g.employer_id,'office',b.office_id,'worker',b.staff_id,
   'person',g.subject_person_id,'actorPerson',g.holder_person_id,'subjectActor',subject_actor,'grant',g.version,
   'binding',b.version,'mode',g.mode_version,'assignment',b.assignment_version,'employment',b.employment_version,
   'personPins',target.version_pins,'proof',proof);
 return verdict;
end$$;

create function private.attendance_v2_external_work_head(p_auth jsonb,p_day date)
returns private.attendance_v2_external_work_declarations language sql stable security invoker set search_path='' as $$
 select d.* from private.attendance_v2_external_work_declarations d
 where (d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date)
  =((p_auth->>'organization')::uuid,(p_auth->>'employer')::uuid,(p_auth->>'office')::uuid,(p_auth->>'worker')::uuid,p_day)
 order by d.revision desc limit 1
$$;
create function private.attendance_v2_external_work_matches(d private.attendance_v2_external_work_declarations,p_auth jsonb)
returns boolean language sql stable security invoker set search_path='' as $$
 select coalesce((d.subject_person_id,d.mode_version,d.assignment_version,d.employment_version)
   =((p_auth->>'person')::uuid,(p_auth->>'mode')::bigint,(p_auth->>'assignment')::bigint,(p_auth->>'employment')::bigint)
  and d.evidence_pins=(p_auth->'personPins')-'authorizationDate',false)
$$;
create function private.attendance_v2_external_work_same_subject(a jsonb,b jsonb)
returns boolean language sql immutable security invoker set search_path='' as $$
 select coalesce(a->>'organization'=b->>'organization' and a->>'employer'=b->>'employer' and a->>'office'=b->>'office'
 and a->>'worker'=b->>'worker' and a->>'person'=b->>'person' and a->>'subjectActor'=b->>'subjectActor'
 and a->>'mode'=b->>'mode' and a->>'assignment'=b->>'assignment' and a->>'employment'=b->>'employment'
 and a->'personPins'=b->'personPins',false)
$$;
create function private.attendance_v2_external_work_own(p_org uuid,p_day date,p_operation text,p_writer boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare n bigint; v bigint; t timestamptz:=pg_catalog.clock_timestamp();
begin
 if p_operation not in ('attendance-external-work-submit-own','attendance-external-work-view-own') then return null;end if;
 select count(*),min(e.version) into n,v from private.attendance_v2_privilege_events e
 where (e.organization_id,e.holder_actor_id,e.operation,e.relation,e.kind)=(p_org,auth.uid(),p_operation,'own','grant')
 and e.scope_from<=p_day and e.scope_until>p_day and (private.attendance_v2_privilege_current_event(e.version,t)).version=e.version;
 if n<>1 then return null;end if;
 return private.attendance_v2_external_work_authority(p_org,p_day,p_operation,v,p_writer);
end$$;

-- Return only own declared intervals and old confirmed reference (not adopted).
-- No person/actor/tenant from outside the current holder's local employer.
create function private.attendance_v2_external_work_view(d private.attendance_v2_external_work_declarations)
returns jsonb language sql stable security invoker set search_path='' as $$
 select case when d.declaration_id is null then null else
  pg_catalog.jsonb_build_object('id',d.declaration_id,'kind',d.declaration_kind,'intervals',d.intervals,
   'status',coalesce((select r.outcome from private.attendance_v2_external_work_reviews r where r.declaration_id=d.declaration_id),'pending'),
   'reason',(select r.reason from private.attendance_v2_external_work_reviews r where r.declaration_id=d.declaration_id)) end
$$;

create function public.read_attendance_v2_external_work_own_day(p_organization_id uuid,p_work_date date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v jsonb; s jsonb; d private.attendance_v2_external_work_declarations%rowtype;
 old private.attendance_v2_external_work_declarations%rowtype; current_view jsonb; prior_view jsonb; submit_pin bigint;
begin
 v:=private.attendance_v2_external_work_own(p_organization_id,p_work_date,'attendance-external-work-view-own',false);
 if v is null then return '{"status":"denied"}';end if;
 -- Only query submit grants on the already-authorized subject. A grant for
 -- another employer or binding never implies permission to submit this day.
 select e.version into submit_pin from private.attendance_v2_privilege_events e
 where (e.organization_id,e.employer_id,e.subject_person_id,e.holder_actor_id,e.operation,e.relation)
  =(p_organization_id,(v->>'employer')::uuid,(v->>'person')::uuid,auth.uid(),'attendance-external-work-submit-own','own')
  and e.scope_from<=p_work_date and e.scope_until>p_work_date
  and (private.attendance_v2_privilege_current_event(e.version,pg_catalog.clock_timestamp())).version=e.version
  and (select count(*) from private.attendance_v2_privilege_events x
   where (x.organization_id,x.holder_actor_id,x.operation,x.relation)=(p_organization_id,auth.uid(),'attendance-external-work-submit-own','own')
    and x.scope_from<=p_work_date and x.scope_until>p_work_date
    and (private.attendance_v2_privilege_current_event(x.version,pg_catalog.clock_timestamp())).version=x.version)=1;
 if submit_pin is not null then
  s:=private.attendance_v2_external_work_authority(p_organization_id,p_work_date,'attendance-external-work-submit-own',submit_pin,false);
  if not private.attendance_v2_external_work_same_subject(v,s) then s:=null;end if;
 end if;
 d:=private.attendance_v2_external_work_head(v,p_work_date);
 if d.declaration_id is not null and not private.attendance_v2_external_work_matches(d,v) then return '{"status":"held"}';end if;
 current_view:=private.attendance_v2_external_work_view(d);
 select p.* into old from private.attendance_v2_external_work_declarations p
 join private.attendance_v2_external_work_reviews r on r.declaration_id=p.declaration_id and r.outcome='confirmed'
 where (p.organization_id,p.employer_id,p.office_id,p.worker_id,p.work_date)=(d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date)
 and p.revision<d.revision and private.attendance_v2_external_work_matches(p,v)
 order by p.revision desc limit 1;
 prior_view:=private.attendance_v2_external_work_view(old);
 if private.attendance_v2_external_work_own(p_organization_id,p_work_date,'attendance-external-work-view-own',false) is distinct from v
   or private.attendance_v2_external_work_head(v,p_work_date) is distinct from d
   or (s is not null and private.attendance_v2_external_work_authority(p_organization_id,p_work_date,'attendance-external-work-submit-own',submit_pin,false) is distinct from s)
 then return '{"status":"held"}';end if;
 return pg_catalog.jsonb_build_object('status','ready','workDate',p_work_date,
   'viewGrant',(v->>'grant')::bigint,'submitGrant',(s->>'grant')::bigint,'mode',(v->>'mode')::bigint,
   'current',current_view,'previousConfirmed',prior_view);
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}';
end$$;

create function public.submit_attendance_v2_external_work_day(
 p_organization_id uuid,p_work_date date,p_view_grant bigint,p_submit_grant bigint,p_mode bigint,p_expected_head uuid,
 p_request_id uuid,p_kind text,p_intervals jsonb,p_revision_reason text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v jsonb;s jsonb; payload jsonb; d private.attendance_v2_external_work_declarations%rowtype; inserted uuid;
begin
 if p_request_id is null or p_mode is null or p_view_grant is null or p_submit_grant is null
  or p_revision_reason is null or p_revision_reason not in ('initial','time','contract-order','scheduled-status','coverage')
  or ((p_expected_head is null) is distinct from (p_revision_reason='initial')) then return '{"status":"held"}';end if;
 payload:=private.attendance_v2_external_work_payload(p_kind,p_intervals);
 if payload is null then return '{"status":"held"}';end if;
 -- Before acquiring a write lock, explicitly constrain the two purpose
 -- grants to one employer/subject, avoiding a competing cross-employer lock.
 if not exists(select 1 from private.attendance_v2_privilege_events a
  join private.attendance_v2_privilege_events b on
   (b.organization_id,b.employer_id,b.subject_person_id,b.holder_actor_id)=(a.organization_id,a.employer_id,a.subject_person_id,a.holder_actor_id)
  where (a.organization_id,a.holder_actor_id,a.version,a.operation,a.relation)=(p_organization_id,auth.uid(),p_submit_grant,'attendance-external-work-submit-own','own')
   and (b.version,b.operation,b.relation)=(p_view_grant,'attendance-external-work-view-own','own'))
 then return '{"status":"denied"}';end if;
 s:=private.attendance_v2_external_work_own(p_organization_id,p_work_date,'attendance-external-work-submit-own',true);
 if s is null or (s->>'grant')::bigint is distinct from p_submit_grant or (s->>'mode')::bigint is distinct from p_mode then return '{"status":"denied"}';end if;
 v:=private.attendance_v2_external_work_own(p_organization_id,p_work_date,'attendance-external-work-view-own',false);
 if not private.attendance_v2_external_work_same_subject(s,v) or (v->>'grant')::bigint is distinct from p_view_grant then return '{"status":"denied"}';end if;
 d:=private.attendance_v2_external_work_head(s,p_work_date);
 if d.declaration_id is distinct from p_expected_head
  or (d.declaration_id is not null and not private.attendance_v2_external_work_matches(d,s)) then return '{"status":"changed"}';end if;
 if d.declaration_id is not null and d.declaration_kind=p_kind and d.intervals=payload->'intervals'
  and not (p_revision_reason='coverage' and exists(select 1 from private.attendance_v2_external_work_reviews q
    where q.declaration_id=d.declaration_id and q.outcome='returned')) then return '{"status":"held"}';end if;
 insert into private.attendance_v2_external_work_declarations
  (request_id,organization_id,employer_id,office_id,worker_id,subject_person_id,actor_id,work_date,
   mode_version,assignment_version,employment_version,evidence_pins,submit_grant_version,previous_id,
   declaration_kind,intervals,revision_reason,recorded_at)
 values(p_request_id,p_organization_id,(s->>'employer')::uuid,(s->>'office')::uuid,(s->>'worker')::uuid,(s->>'person')::uuid,
  auth.uid(),p_work_date,p_mode,(s->>'assignment')::bigint,(s->>'employment')::bigint,(s->'personPins')-'authorizationDate',
  p_submit_grant,p_expected_head,p_kind,payload->'intervals',p_revision_reason,pg_catalog.clock_timestamp())
 returning declaration_id into inserted;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
 values(p_organization_id,auth.uid(),'attendance_v2.external_work.submitted','attendance_v2_external_work_declaration',
  inserted::text,auth.jwt()->>'session_id',p_request_id::text,'success');
 if private.attendance_v2_external_work_own(p_organization_id,p_work_date,'attendance-external-work-submit-own',true) is distinct from s
  or private.attendance_v2_external_work_own(p_organization_id,p_work_date,'attendance-external-work-view-own',false) is distinct from v
 then raise check_violation;end if;
 return pg_catalog.jsonb_build_object('status','submitted','workDate',p_work_date,'id',inserted);
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}';
end$$;

-- Current reviewer roles only; no directory of external employers, raw
-- organization/worker IDs, raw grant candidates or cross-workspace count.
create function public.read_attendance_v2_external_work_review_day(p_organization_id uuid,p_work_date date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare candidate record; a jsonb; d private.attendance_v2_external_work_declarations%rowtype; r private.attendance_v2_external_work_reviews%rowtype;
 card jsonb; result jsonb:='[]'; checked_cards jsonb:='[]'; checked_authorities jsonb:='[]'; item jsonb; label text; now_at timestamptz:=pg_catalog.clock_timestamp();
 n integer; seen integer:=0;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or p_work_date is null or p_work_date not between date '1000-01-01' and least((now_at at time zone 'Asia/Tokyo')::date-1,date '9999-11-30')
  or not private.attendance_v2_manual_initial_session_at(now_at) then return '{"status":"denied"}';end if;
 select count(*) into n from (select e.version from private.attendance_v2_privilege_events e
  where (e.organization_id,e.holder_actor_id,e.operation,e.relation,e.kind)=(p_organization_id,auth.uid(),'attendance-external-work-confirm','other','grant')
   and e.scope_from<=p_work_date and e.scope_until>p_work_date
   and (private.attendance_v2_privilege_current_event(e.version,now_at)).version=e.version limit 41) q;
 if n=0 then return '{"status":"denied"}';end if;
 if n>40 then return '{"status":"held"}';end if;
 for candidate in select e.version,e.employer_id,e.subject_person_id from private.attendance_v2_privilege_events e
  where (e.organization_id,e.holder_actor_id,e.operation,e.relation,e.kind)=(p_organization_id,auth.uid(),'attendance-external-work-confirm','other','grant')
   and e.scope_from<=p_work_date and e.scope_until>p_work_date
   and (private.attendance_v2_privilege_current_event(e.version,now_at)).version=e.version
  order by e.employer_id,e.subject_person_id,e.version limit 41
 loop
  seen:=seen+1; if seen>40 then return '{"status":"held"}';end if;
  -- Ambiguous grants fail closed for this subject, not for unrelated staff.
  if (select count(*) from private.attendance_v2_privilege_events x where
    (x.organization_id,x.employer_id,x.subject_person_id,x.holder_actor_id,x.operation,x.relation)
     =(p_organization_id,candidate.employer_id,candidate.subject_person_id,auth.uid(),'attendance-external-work-confirm','other')
     and x.scope_from<=p_work_date and x.scope_until>p_work_date
     and (private.attendance_v2_privilege_current_event(x.version,now_at)).version=x.version)<>1 then continue;end if;
  a:=private.attendance_v2_external_work_authority(p_organization_id,p_work_date,'attendance-external-work-confirm',candidate.version,false);
  if a is null then continue;end if;
  checked_authorities:=checked_authorities||pg_catalog.jsonb_build_array(a);
  d:=private.attendance_v2_external_work_head(a,p_work_date);
  if d.declaration_id is null or not private.attendance_v2_external_work_matches(d,a) or d.actor_id=auth.uid()
    or d.subject_person_id=(a->>'actorPerson')::uuid then continue;end if;
  select x.* into r from private.attendance_v2_external_work_reviews x where x.declaration_id=d.declaration_id;
  -- Confirm authority alone doesn't disclose another reviewer's final data.
  if r.review_id is not null and r.actor_id<>auth.uid() then continue;end if;
  label:=private.attendance_v2_ordinary_staff_label(p_organization_id,(a->>'employer')::uuid,(a->>'worker')::uuid,
    (a->>'assignment')::bigint,(a->>'subjectActor')::uuid,pg_catalog.clock_timestamp(),false);
  if label is null then continue;end if;
  card:=private.attendance_v2_external_work_view(d);
  if private.attendance_v2_external_work_authority(p_organization_id,p_work_date,'attendance-external-work-confirm',candidate.version,false) is distinct from a
   or private.attendance_v2_external_work_head(a,p_work_date) is distinct from d
   or private.attendance_v2_external_work_view(d) is distinct from card then continue;end if;
  result:=result||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('workerLabel',label,
    'grant',candidate.version,'mode',(a->>'mode')::bigint,'declaration',card));
  checked_cards:=checked_cards||pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('authority',a,'card',card,'label',label));
 end loop;
 -- A grant ledger candidate alone is not admission. A genuinely authorized
 -- subject may have no declaration, but no live subject means no queue.
 if pg_catalog.jsonb_array_length(checked_authorities)=0 then return '{"status":"denied"}';end if;
 for a in select value from pg_catalog.jsonb_array_elements(checked_authorities) loop
  if private.attendance_v2_external_work_authority(p_organization_id,p_work_date,'attendance-external-work-confirm',(a->>'grant')::bigint,false)
   is distinct from a then return '{"status":"held"}';end if;
 end loop;
 -- Earlier cards were read before later scoped employers. Revalidate the
 -- exact authority, current head/status and member label for every card
 -- under retained locks; no partial stale list may escape.
 for item in select value from pg_catalog.jsonb_array_elements(checked_cards) loop
  a:=item->'authority';
  if private.attendance_v2_external_work_authority(p_organization_id,p_work_date,'attendance-external-work-confirm',(a->>'grant')::bigint,false)
   is distinct from a then return '{"status":"held"}';end if;
  d:=private.attendance_v2_external_work_head(a,p_work_date);
  if d.declaration_id is null or not private.attendance_v2_external_work_matches(d,a)
   or private.attendance_v2_external_work_view(d) is distinct from item->'card'
   or private.attendance_v2_ordinary_staff_label(p_organization_id,(a->>'employer')::uuid,(a->>'worker')::uuid,
     (a->>'assignment')::bigint,(a->>'subjectActor')::uuid,pg_catalog.clock_timestamp(),false)
     is distinct from item->>'label' then return '{"status":"held"}';end if;
 end loop;
 if (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date is distinct from (now_at at time zone 'Asia/Tokyo')::date
  or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp()) then return '{"status":"denied"}';end if;
 return pg_catalog.jsonb_build_object('status','ready','workDate',p_work_date,'tasks',result);
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}';
end$$;

create function public.review_attendance_v2_external_work_day(
 p_organization_id uuid,p_work_date date,p_grant bigint,p_mode bigint,p_declaration_id uuid,p_request_id uuid,p_outcome text,p_reason text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare a jsonb; d private.attendance_v2_external_work_declarations%rowtype; checked jsonb;
begin
 if p_request_id is null or p_declaration_id is null or p_mode is null or p_grant is null
  or p_outcome is null or p_outcome not in ('confirmed','returned')
  or ((p_outcome='returned') is distinct from (p_reason is not null))
  or (p_reason is not null and p_reason not in ('details-incomplete','overlap','source-unclear')) then return '{"status":"held"}';end if;
 a:=private.attendance_v2_external_work_authority(p_organization_id,p_work_date,'attendance-external-work-confirm',p_grant,true);
 if a is null or (a->>'mode')::bigint is distinct from p_mode then return '{"status":"denied"}';end if;
 if (select count(*) from private.attendance_v2_privilege_events e where
   (e.organization_id,e.employer_id,e.subject_person_id,e.holder_actor_id,e.operation,e.relation)
    =(p_organization_id,(a->>'employer')::uuid,(a->>'person')::uuid,auth.uid(),'attendance-external-work-confirm','other')
    and e.scope_from<=p_work_date and e.scope_until>p_work_date
    and (private.attendance_v2_privilege_current_event(e.version,pg_catalog.clock_timestamp())).version=e.version)<>1 then return '{"status":"denied"}';end if;
 d:=private.attendance_v2_external_work_head(a,p_work_date);
 if d.declaration_id is distinct from p_declaration_id or not private.attendance_v2_external_work_matches(d,a)
  or d.actor_id=auth.uid() or d.subject_person_id=(a->>'actorPerson')::uuid then return '{"status":"held"}';end if;
 if exists(select 1 from private.attendance_v2_external_work_reviews r where r.declaration_id=d.declaration_id) then return '{"status":"changed"}';end if;
 checked:=private.attendance_v2_external_work_payload(d.declaration_kind,d.intervals);
 if checked is null or (p_outcome='confirmed' and checked->>'complete' is distinct from 'true') then return '{"status":"held"}';end if;
 insert into private.attendance_v2_external_work_reviews(declaration_id,request_id,organization_id,actor_id,reviewer_person_id,
  confirm_grant_version,evidence_pins,outcome,reason,recorded_at)
 values(d.declaration_id,p_request_id,p_organization_id,auth.uid(),(a->>'actorPerson')::uuid,p_grant,
  (a->'personPins')-'authorizationDate',p_outcome,p_reason,pg_catalog.clock_timestamp());
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
 values(p_organization_id,auth.uid(),'attendance_v2.external_work.'||p_outcome,'attendance_v2_external_work_declaration',
  d.declaration_id::text,auth.jwt()->>'session_id',p_request_id::text,'success');
 if private.attendance_v2_external_work_authority(p_organization_id,p_work_date,'attendance-external-work-confirm',p_grant,true) is distinct from a
  then raise check_violation;end if;
 return pg_catalog.jsonb_build_object('status',p_outcome,'workDate',p_work_date,'id',d.declaration_id);
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}';
end$$;

-- Downstream private provider: exact existing view-confirmed grant for this
-- employer's subject/day, no outside tenant access. An absent, pending,
-- superseded, incomplete, or ambiguous day is held, never zero. Confirmed
-- intervals are employer-local evidence; legal aggregation not attested.
create function private.read_attendance_v2_external_work_confirmed_day(
 p_organization_id uuid,p_work_date date,p_grant bigint,p_binding bigint
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare a jsonb;d private.attendance_v2_external_work_declarations%rowtype;r private.attendance_v2_external_work_reviews%rowtype;checked jsonb;
begin
 a:=private.attendance_v2_external_work_authority(p_organization_id,p_work_date,'attendance-external-work-view-confirmed',p_grant,false);
 if a is null or (a->>'binding')::bigint is distinct from p_binding then return null;end if;
 d:=private.attendance_v2_external_work_head(a,p_work_date);
 if d.declaration_id is null or not private.attendance_v2_external_work_matches(d,a) then return '{"status":"held"}';end if;
 select x.* into r from private.attendance_v2_external_work_reviews x where x.declaration_id=d.declaration_id;
 checked:=private.attendance_v2_external_work_payload(d.declaration_kind,d.intervals);
 if r.outcome is distinct from 'confirmed' or r.actor_id=d.actor_id or r.reviewer_person_id=d.subject_person_id
  or r.evidence_pins is distinct from d.evidence_pins or checked->>'complete' is distinct from 'true'
  or private.attendance_v2_external_work_authority(p_organization_id,p_work_date,'attendance-external-work-view-confirmed',p_grant,false) is distinct from a
  or private.attendance_v2_external_work_head(a,p_work_date) is distinct from d
 then return '{"status":"held"}';end if;
 return pg_catalog.jsonb_build_object('status','confirmed-evidence','workDate',p_work_date,'sourceRef',d.declaration_id,
  'revision',d.revision,'reviewRef',r.review_id,'kind',d.declaration_kind,'intervals',d.intervals,
  'legalAggregation','not-attested');
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}';
end$$;

-- Navigation is only a conservative authorized date hint, not a record
-- read, a confirmation count, or a role inference. No arbitrary directory.
create function public.read_attendance_v2_external_work_navigation(p_organization_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare t timestamptz:=pg_catalog.clock_timestamp();today date:=(t at time zone 'Asia/Tokyo')::date;
 candidate record;a jsonb; own_pin jsonb; admin_pin jsonb; own_date date; admin_date date; n integer;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or not private.attendance_v2_manual_initial_session_at(t) then return '{"status":"denied"}';end if;
 select count(*) into n from (select e.version from private.attendance_v2_privilege_events e
  where e.organization_id=p_organization_id and e.holder_actor_id=auth.uid() and e.kind='grant'
   and ((e.operation,e.relation)=('attendance-external-work-view-own','own') or
        (e.operation,e.relation)=('attendance-external-work-confirm','other'))
   and e.scope_from<=least(today-1,e.scope_until-1)
   and (private.attendance_v2_privilege_current_event(e.version,t)).version=e.version limit 41) q;
 if n=0 then return '{"status":"denied"}';end if;
 if n>40 then return '{"status":"held"}';end if;
 for candidate in select e.version,e.operation,e.employer_id,e.subject_person_id,least(today-1,e.scope_until-1) as date_hint
  from private.attendance_v2_privilege_events e
  where e.organization_id=p_organization_id and e.holder_actor_id=auth.uid() and e.kind='grant'
   and ((e.operation,e.relation)=('attendance-external-work-view-own','own') or
        (e.operation,e.relation)=('attendance-external-work-confirm','other'))
   and e.scope_from<=least(today-1,e.scope_until-1)
   and (private.attendance_v2_privilege_current_event(e.version,t)).version=e.version
  order by e.employer_id,e.subject_person_id,e.version loop
  if (select count(*) from private.attendance_v2_privilege_events e where
      (e.organization_id,e.holder_actor_id,e.operation)=(p_organization_id,auth.uid(),candidate.operation)
      and (candidate.operation='attendance-external-work-view-own' or
       (e.employer_id,e.subject_person_id)=(candidate.employer_id,candidate.subject_person_id))
      and e.scope_from<=candidate.date_hint and e.scope_until>candidate.date_hint
      and (private.attendance_v2_privilege_current_event(e.version,t)).version=e.version)<>1 then continue;end if;
  a:=private.attendance_v2_external_work_authority(p_organization_id,candidate.date_hint,candidate.operation,candidate.version,false);
  if a is null then continue;end if;
  if candidate.operation='attendance-external-work-view-own' then
   if own_date is null or candidate.date_hint>own_date then own_date:=candidate.date_hint;own_pin:=a;end if;
  else
   if admin_date is null or candidate.date_hint>admin_date then admin_date:=candidate.date_hint;admin_pin:=a;end if;
  end if;
 end loop;
 if (own_pin is not null and private.attendance_v2_external_work_authority(p_organization_id,own_date,'attendance-external-work-view-own',(own_pin->>'grant')::bigint,false) is distinct from own_pin)
  or (admin_pin is not null and private.attendance_v2_external_work_authority(p_organization_id,admin_date,'attendance-external-work-confirm',(admin_pin->>'grant')::bigint,false) is distinct from admin_pin)
  or (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date is distinct from today
    or not private.attendance_v2_manual_initial_session_at(pg_catalog.clock_timestamp())
    or (own_date is null and admin_date is null) then return '{"status":"denied"}';end if;
 return pg_catalog.jsonb_build_object('status','ready','ownDate',own_date,'adminDate',admin_date);
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}';
end$$;

revoke all on function private.attendance_v2_external_work_payload(text,jsonb),
 private.attendance_v2_external_work_authority(uuid,date,text,bigint,boolean),
 private.attendance_v2_external_work_head(jsonb,date),
 private.attendance_v2_external_work_matches(private.attendance_v2_external_work_declarations,jsonb),
 private.attendance_v2_external_work_same_subject(jsonb,jsonb),
 private.attendance_v2_external_work_own(uuid,date,text,boolean),
 private.attendance_v2_external_work_view(private.attendance_v2_external_work_declarations),
 private.read_attendance_v2_external_work_confirmed_day(uuid,date,bigint,bigint),
 public.read_attendance_v2_external_work_navigation(uuid),
 public.read_attendance_v2_external_work_own_day(uuid,date),
 public.submit_attendance_v2_external_work_day(uuid,date,bigint,bigint,bigint,uuid,uuid,text,jsonb,text),
 public.read_attendance_v2_external_work_review_day(uuid,date),
 public.review_attendance_v2_external_work_day(uuid,date,bigint,bigint,uuid,uuid,text,text)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_external_work_navigation(uuid),
 public.read_attendance_v2_external_work_own_day(uuid,date),
 public.submit_attendance_v2_external_work_day(uuid,date,bigint,bigint,bigint,uuid,uuid,text,jsonb,text),
 public.read_attendance_v2_external_work_review_day(uuid,date),
 public.review_attendance_v2_external_work_day(uuid,date,bigint,bigint,uuid,uuid,text,text) to authenticated;
