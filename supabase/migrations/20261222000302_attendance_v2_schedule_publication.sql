-- #294: current V1 source -> a fixed proposal -> another person's
-- reauthenticated confirmation. This private ledger is scheduled work only.
-- No attendance, legal working-hours, payroll, notifications or V1 mutation.
create table private.attendance_v2_schedule_proposals (
  proposal_id uuid primary key default pg_catalog.gen_random_uuid(),
  review_id uuid not null unique default pg_catalog.gen_random_uuid(),
  organization_id uuid not null,
  employer_id uuid not null references private.attendance_v2_identity_employers(employer_id),
  office_id uuid not null,
  worker_id uuid not null,
  worker_person_id uuid not null,
  work_date date not null check (work_date between date '1000-01-01' and date '9999-12-30'),
  binding_version bigint not null references private.attendance_v2_privilege_bindings(version),
  office_binding_version bigint not null references private.attendance_v2_privilege_bindings(version),
  mode_version bigint not null,
  proposer_grant_version bigint not null references private.attendance_v2_privilege_events(version),
  proposer_actor_id uuid not null,
  proposer_person_id uuid not null check (proposer_person_id<>worker_person_id),
  previous_proposal_id uuid references private.attendance_v2_schedule_proposals(proposal_id),
  source_snapshot jsonb not null,
  source_pin text not null check (length(source_pin)=64 and source_pin ~ '^[0-9a-f]{64}$'),
  proposed_at timestamptz not null,
  expires_at timestamptz not null check (expires_at>proposed_at and expires_at<=proposed_at+interval '30 minutes')
);
create index attendance_v2_schedule_proposal_day on private.attendance_v2_schedule_proposals
  (organization_id,employer_id,office_id,worker_id,work_date,mode_version,proposed_at desc,proposal_id);
create table private.attendance_v2_schedule_versions (
  version bigint generated always as identity (minvalue 1 maxvalue 9007199254740991 no cycle) primary key,
  proposal_id uuid not null unique references private.attendance_v2_schedule_proposals(proposal_id),
  reviewer_grant_version bigint not null references private.attendance_v2_privilege_events(version),
  reviewer_actor_id uuid not null,
  reviewer_person_id uuid not null,
  confirmed_at timestamptz not null
);
alter table private.attendance_v2_schedule_proposals enable row level security;
alter table private.attendance_v2_schedule_proposals force row level security;
alter table private.attendance_v2_schedule_versions enable row level security;
alter table private.attendance_v2_schedule_versions force row level security;
revoke all on private.attendance_v2_schedule_proposals,private.attendance_v2_schedule_versions
  from public,anon,authenticated,service_role,mcp_import;
revoke all on sequence private.attendance_v2_schedule_versions_version_seq
  from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_schedule_proposals_immutable
  before update or delete or truncate on private.attendance_v2_schedule_proposals for each statement
  execute function private.attendance_v2_privilege_immutable();
create trigger attendance_v2_schedule_versions_immutable
  before update or delete or truncate on private.attendance_v2_schedule_versions for each statement
  execute function private.attendance_v2_privilege_immutable();

-- p_actor is always auth.uid() except when independent review rechecks the
-- saved proposer. The current browser/session check is separate and applies
-- to every public route. The write path holds employer then org/mode/actor
-- and links in that order, keeping the authorizing records stable.
create function private.attendance_v2_schedule_grant(
  p_org uuid,p_version bigint,p_day date,p_operation text,p_actor uuid,p_at timestamptz
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  g private.attendance_v2_privilege_events%rowtype;
  b private.attendance_v2_privilege_bindings%rowtype;
  issuer private.attendance_v2_privilege_events%rowtype;
  worker_person uuid; legacy_staff uuid; worker_actor uuid; display_name text; office_label text;
  office_count bigint; office_binding bigint;
begin
  if p_operation not in ('attendance-schedule-propose','attendance-schedule-confirm')
    or p_day not between date '1000-01-01' and date '9999-12-30'
    or p_org is null or p_actor is null or p_version is null or p_day is null then return null; end if;
  g:=private.attendance_v2_privilege_current_event(p_version,p_at);
  if g.version is null or (g.organization_id,g.operation,g.relation,g.kind,g.holder_actor_id)
    is distinct from (p_org,p_operation,'other','grant',p_actor)
    or p_day<g.scope_from or p_day>=g.scope_until
    or not exists(select 1 from private.attendance_v2_office_controls c
      where (c.organization_id,c.mode,c.state_version)=(p_org,'formal',g.mode_version))
    or not private.attendance_v2_privilege_actor_is_current(g.employer_id,g.holder_staff_id,g.holder_actor_id,g.holder_person_id,
      g.holder_account_version,g.holder_authority_version,g.holder_incident_version,p_at)
    or not private.attendance_v2_ordinary_active_member(p_org,p_actor,p_at)
    or not private.attendance_v2_privilege_binding_is_current(g.binding_version,p_at)
    or exists(select 1 from private.attendance_v2_privilege_events sibling
      join private.attendance_v2_privilege_bindings q on q.version=sibling.binding_version
      join private.attendance_v2_privilege_bindings our on our.version=g.binding_version
      where sibling.version<>g.version and sibling.active and sibling.kind='grant' and sibling.relation='other'
        and (sibling.organization_id,sibling.employer_id,sibling.operation,sibling.holder_actor_id,sibling.mode_version,
          q.staff_id,q.office_id)=(p_org,g.employer_id,g.operation,p_actor,g.mode_version,our.staff_id,our.office_id)
        and p_day>=sibling.scope_from and p_day<sibling.scope_until
        and (private.attendance_v2_privilege_current_event(sibling.version,p_at)).version=sibling.version)
  then return null; end if;
  select * into b from private.attendance_v2_privilege_bindings x where x.version=g.binding_version
    and (x.organization_id,x.employer_id,x.binding_kind)=(p_org,g.employer_id,'worker');
  if not found or p_day<b.valid_from or p_day>=b.valid_until or not exists(
    select 1 from private.attendance_v2_ordinary_approval_cases c
    join private.attendance_v2_ordinary_offer_starts s on s.case_id=c.case_id
    join private.attendance_v2_ordinary_offers o on o.offer_id=s.offer_id
    join private.attendance_v2_ordinary_approval_confirmations f
      on f.case_id=c.case_id and f.actor_id=c.reviewer_actor_id
    where (c.case_id,c.organization_id,c.employer_id,c.office_id,c.mode_version,c.issuer_version,c.binding_version,
      c.worker_id,c.worker_person_id,c.operation,c.target_actor_id,c.target_staff_id,
      c.scope_from,c.scope_until,c.valid_from,c.valid_until)
      =(g.decision_id,p_org,g.employer_id,b.office_id,g.mode_version,g.basis_version,g.binding_version,
      b.staff_id,g.subject_person_id,g.operation,p_actor,g.holder_staff_id,g.scope_from,g.scope_until,g.valid_from,g.valid_until)
      and c.action='issue' and c.protected_intake_required
      and (o.organization_id,o.employer_id,o.binding_version,o.operation,o.action)=(p_org,g.employer_id,b.version,g.operation,'issue')
      and f.confirmed_at>=c.recorded_at and f.confirmed_at<c.expires_at)
  then return null; end if;
  -- V1 shifts carry a workspace, not a canonical workplace. This initial
  -- path can't attribute their time in a multi-office/employer workspace.
  select count(*),min(x.version) into office_count,office_binding from private.attendance_v2_privilege_bindings x
    where x.organization_id=p_org and x.binding_kind='office-settings'
    and private.attendance_v2_privilege_binding_is_current(x.version,p_at);
  if office_count<>1 or not exists(select 1 from private.attendance_v2_privilege_bindings x
    where (x.version,x.employer_id,x.office_id)=(office_binding,g.employer_id,b.office_id)
      and p_day>=x.valid_from and p_day<x.valid_until) then return null; end if;
  issuer:=private.attendance_v2_privilege_current_event(g.basis_version,p_at);
  if issuer.version is null or issuer.kind is distinct from 'responsible'
    or (private.attendance_v2_office_grant_issuer(p_org,b.office_id,issuer.holder_actor_id,p_at)).version is distinct from issuer.version
    or not private.attendance_v2_ordinary_active_member(p_org,issuer.holder_actor_id,p_at)
  then return null; end if;
  select s.person_id,a.legacy_staff_id,v.user_id into worker_person,legacy_staff,worker_actor
  from private.attendance_v2_identity_staff s
  join private.attendance_v2_identity_revisions a on a.version=b.assignment_version
    and (a.kind,a.organization_id,a.employer_id,a.staff_id)=('assignment',p_org,g.employer_id,b.staff_id)
  join private.attendance_v2_identity_revisions ec on ec.version=b.employment_version
    and (ec.kind,ec.employer_id,ec.staff_id,ec.entity_id)=('employment',g.employer_id,b.staff_id,a.employment_contract_id)
  join public.staffs v on (v.organization_id,v.id)=(p_org,a.legacy_staff_id) and v.deleted_at is null and v.archived_at is null
  where (s.employer_id,s.staff_id)=(g.employer_id,b.staff_id)
    and a.effective_from<=p_day and (a.effective_until is null or p_day<a.effective_until)
    and ec.effective_from<=p_day and (ec.effective_until is null or p_day<ec.effective_until)
    and (private.resolve_attendance_v2_identity_person_at(g.employer_id,b.staff_id,v.user_id,p_at)->>'personId')::uuid=s.person_id;
  if not found or worker_actor is null or worker_person is distinct from g.subject_person_id or worker_person=g.holder_person_id
    or worker_actor=p_actor or not private.attendance_v2_ordinary_active_member(p_org,worker_actor,p_at)
    or exists(select 1 from private.attendance_v2_identity_incident_state(g.employer_id,b.staff_id,p_day,p_day+1,p_at) i where i.blocked)
  then return null; end if;
  display_name:=private.attendance_v2_ordinary_staff_label(p_org,g.employer_id,b.staff_id,b.assignment_version,worker_actor,p_at,false);
  office_label:=private.attendance_v2_ordinary_office_label(p_org,g.employer_id,b.office_id,issuer.version);
  if display_name is null or office_label is null then return null; end if;
  return jsonb_build_object('grantVersion',g.version,'modeVersion',g.mode_version,'bindingVersion',b.version,
    'employer',g.employer_id,'office',b.office_id,'officeBindingVersion',office_binding,'worker',b.staff_id,'person',g.holder_person_id,
    'workerPerson',worker_person,'legacyStaff',legacy_staff,'workerActor',worker_actor,'issuerActor',issuer.holder_actor_id,
    'workerLabel',display_name,'officeLabel',office_label);
end $$;

create function private.attendance_v2_schedule_day_shift_ids(p_org uuid,p_staff uuid,p_day date)
returns table(id uuid) language sql stable security invoker set search_path='' as $$
  with bounds as (select p_day::timestamp at time zone 'Asia/Tokyo' lo,(p_day+1)::timestamp at time zone 'Asia/Tokyo' hi)
  select s.id from public.shifts s cross join bounds t
    where s.organization_id=p_org and s.deleted_at is null and s.status in ('published','cancelled')
      and s.start_at<t.hi and s.end_at>t.lo
      and (exists(select 1 from public.shift_staffs x where (x.shift_id,x.staff_id)=(s.id,p_staff))
        or exists(select 1 from public.shift_segments q join public.shift_segment_staffs x on x.segment_id=q.id
          where (q.shift_id,x.staff_id)=(s.id,p_staff)))
    order by s.id limit 65
$$;

-- Match the live V1 shift RLS predicate before serializing. Full worker day
-- holds for incomplete, cross-day, ambiguous or overlapping active shifts.
-- A cancelled shift needs its real assigned intervals; lack of rows isn't a
-- cancellation (or an attendance zero). Same-day second-precision first slice.
create function private.attendance_v2_schedule_source(p_org uuid,p_staff uuid,p_day date)
returns jsonb language sql stable security invoker set search_path='' as $$
  with bounds as (select p_day::timestamp at time zone 'Asia/Tokyo' lo,(p_day+1)::timestamp at time zone 'Asia/Tokyo' hi),
  source as materialized (
    select s.id,s.status,s.start_at,s.end_at,s.xmin::text shift_generation,x.xmin::text link_generation,
      private.can_access_shift(s.id) and x.staff_id is not null visible
    from private.attendance_v2_schedule_day_shift_ids(p_org,p_staff,p_day) q join public.shifts s on s.id=q.id
    left join public.shift_staffs x on (x.shift_id,x.staff_id)=(s.id,p_staff)
  ), own_intervals as materialized (
    select s.*,g.id segment_id,g.start_at begins,g.end_at stops,g.segment_generation,g.assignment_generation
    from source s left join lateral (
      select x.id,x.start_at,x.end_at,x.xmin::text segment_generation,a.xmin::text assignment_generation from public.shift_segments x
      join public.shift_segment_staffs a on a.segment_id=x.id and a.staff_id=p_staff
      where x.shift_id=s.id order by x.start_at,x.id limit 41
    ) g on true
  ), checked as materialized (
    select e.*,count(*) over(partition by e.id) n,
      lag(e.stops) over(partition by e.id order by e.begins,e.stops,e.segment_id) prior
    from own_intervals e
  ), active as (
    select a.*,lag(stops) over(order by begins,stops,id,segment_id) prior_active
    from checked a where a.status='published'
  )
  select case when (select count(*) from source) between 1 and 64
    and (select count(*) from checked) between 1 and 96
    and not exists(select 1 from checked u cross join bounds b
      where not u.visible or u.segment_id is null or u.n>40 or not isfinite(u.start_at) or not isfinite(u.end_at)
        or not isfinite(u.begins) or not isfinite(u.stops) or u.begins<u.start_at or u.stops>u.end_at or u.begins>=u.stops
        or u.begins<b.lo or u.stops>b.hi or u.prior>u.begins
        or (extract(epoch from u.begins)%1)<>0 or (extract(epoch from u.stops)%1)<>0)
    and not exists(select 1 from active a where a.prior_active>a.begins)
  then jsonb_build_object(
    'kind',case when exists(select 1 from active) then 'scheduled' else 'cancelled' end,
    'sources',(select jsonb_agg(
      jsonb_build_object('shift',x.id,'segment',segment_id,'published',x.status='published',
        'originRows',jsonb_build_array(x.shift_generation,x.link_generation,x.segment_generation,x.assignment_generation),
        'startSecond',extract(epoch from (x.begins-b.lo))::integer,'endSecond',extract(epoch from (x.stops-b.lo))::integer)
      order by x.begins,x.stops,x.id,x.segment_id) from checked x cross join bounds b))
  end
$$;

create function private.attendance_v2_schedule_projection(p_snapshot jsonb)
returns jsonb language sql immutable security invoker set search_path='' as $$
  select jsonb_build_object('kind',p_snapshot->'kind','intervals',coalesce(
    (select jsonb_agg(jsonb_build_object('startSecond',q.v->'startSecond','endSecond',q.v->'endSecond')
      order by q.i)
      from jsonb_array_elements(p_snapshot->'sources') with ordinality q(v,i)
      where q.v->>'published'='true'),'[]'::jsonb))
  where p_snapshot is not null
$$;

create function private.attendance_v2_schedule_digest(p_value jsonb)
returns text language sql immutable strict security invoker set search_path='' as $$
  select encode(sha256(convert_to(p_value::text,'UTF8')),'hex')
$$;

create function private.attendance_v2_schedule_browser(p_org uuid,p_at timestamptz)
returns boolean language sql volatile security invoker set search_path='' as $$
  select coalesce(current_setting('transaction_isolation')='read committed'
    and private.attendance_v2_manual_initial_session_at(p_at)
    and exists(select 1 from public.profiles q where q.id=auth.uid() and q.last_organization_id=p_org and q.deleted_at is null)
    and private.attendance_v2_ordinary_active_member(p_org,auth.uid(),p_at)
    and coalesce(private.get_member_shift_action_scope(p_org,auth.uid(),'view') in ('all','assigned'),false),false)
$$;

create function private.attendance_v2_schedule_lock(p_org uuid,p_scope jsonb,p_day date)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare a uuid:=auth.uid(); holder uuid; v_staff uuid;
begin
  if p_scope is null then return false; end if;
  v_staff:=(p_scope->>'legacyStaff')::uuid;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=(p_scope->>'employer')::uuid for no key update;
  if not found then return false; end if;
  perform 1 from private.attendance_v2_office_controls c where (c.organization_id,c.state_version,c.mode)
    =(p_org,(p_scope->>'modeVersion')::bigint,'formal') for share;
  if not found or not private.attendance_v2_privilege_lock_session() then return false; end if;
  perform 1 from public.profiles q where q.id=a and q.last_organization_id=p_org and q.deleted_at is null for share;
  if not found then return false; end if;
  perform 1 from public.organizations o where o.id=p_org and o.deleted_at is null for share;
  if not found then return false; end if;
  select g.holder_actor_id into holder from private.attendance_v2_privilege_events g where g.version=(p_scope->>'grantVersion')::bigint;
  if holder is distinct from a then return false; end if;
  perform 1 from auth.users u where u.id in (a,(p_scope->>'workerActor')::uuid,(p_scope->>'issuerActor')::uuid)
    order by u.id for share;
  perform 1 from public.organization_members m where m.organization_id=p_org and
    m.user_id in (a,(p_scope->>'workerActor')::uuid,(p_scope->>'issuerActor')::uuid) order by m.user_id for share;
  perform 1 from public.staffs x where (x.organization_id,x.id,x.user_id)=(p_org,v_staff,(p_scope->>'workerActor')::uuid)
    and x.deleted_at is null and x.archived_at is null for update;
  if not found then return false; end if;
  perform s.id from public.shifts s join private.attendance_v2_schedule_day_shift_ids(p_org,v_staff,p_day) i on i.id=s.id
    order by s.id for update of s;
  if not found then return false; end if;
  perform t.id from public.shift_segments t join private.attendance_v2_schedule_day_shift_ids(p_org,v_staff,p_day) i on i.id=t.shift_id
    order by t.id for update of t;
  return private.attendance_v2_schedule_browser(p_org,clock_timestamp());
end $$;

create function private.attendance_v2_schedule_head(
  p_org uuid,p_scope jsonb,p_day date
) returns uuid language sql stable security invoker set search_path='' as $$
  select p.proposal_id from private.attendance_v2_schedule_proposals p
  join private.attendance_v2_schedule_versions v using(proposal_id)
  where (p.organization_id,p.employer_id,p.office_id,p.worker_id,p.work_date)
    =(p_org,(p_scope->>'employer')::uuid,(p_scope->>'office')::uuid,(p_scope->>'worker')::uuid,p_day)
  order by v.version desc limit 1
$$;

-- No disappearance is treated as a cancellation. Existing source shifts
-- must still have native assigned evidence; segment edits within the same
-- explicitly retained shift are allowed. A reassignment/deletion has no
-- producer in this slice, and cannot silently shrink a confirmed day.
create function private.attendance_v2_schedule_successor(p_previous uuid,p_source jsonb)
returns boolean language sql stable security invoker set search_path='' as $$
  select p_source is not null and (p_previous is null or exists(
    select 1 from private.attendance_v2_schedule_proposals old
    where old.proposal_id=p_previous and not exists(
      select 1 from jsonb_array_elements(old.source_snapshot->'sources') had
      where not exists(select 1 from jsonb_array_elements(p_source->'sources') has
        where has->>'shift'=had->>'shift'))))
$$;

-- Current confirmer and original proposer must remain separate canonical
-- people and two current, independently issued grants. A proposed version
-- isn't rolled forward to another mode, worker assignment or current source.
create function private.attendance_v2_schedule_reviewable(
  p private.attendance_v2_schedule_proposals,p_reviewer jsonb,p_at timestamptz
) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare owner_grant jsonb;
begin
  if p_reviewer is null or p.proposal_id is null or p.expires_at<=p_at
    or p.proposer_actor_id=auth.uid() or p.proposer_person_id=(p_reviewer->>'person')::uuid
    or (p.employer_id,p.office_id,p.worker_id,p.worker_person_id,p.binding_version,p.office_binding_version,p.mode_version)
      is distinct from ((p_reviewer->>'employer')::uuid,(p_reviewer->>'office')::uuid,(p_reviewer->>'worker')::uuid,
        (p_reviewer->>'workerPerson')::uuid,(p_reviewer->>'bindingVersion')::bigint,(p_reviewer->>'officeBindingVersion')::bigint,
        (p_reviewer->>'modeVersion')::bigint)
    or p.previous_proposal_id is distinct from private.attendance_v2_schedule_head(p.organization_id,p_reviewer,p.work_date)
    or not private.attendance_v2_schedule_successor(p.previous_proposal_id,p.source_snapshot)
  then return false; end if;
  owner_grant:=private.attendance_v2_schedule_grant(p.organization_id,p.proposer_grant_version,p.work_date,
    'attendance-schedule-propose',p.proposer_actor_id,p_at);
  return coalesce(owner_grant is not null and (owner_grant->>'person')::uuid=p.proposer_person_id
    and (owner_grant->'employer',owner_grant->'office',owner_grant->'worker',owner_grant->'workerPerson',
      owner_grant->'legacyStaff',owner_grant->'bindingVersion',owner_grant->'officeBindingVersion',owner_grant->'modeVersion') is not distinct from
      (p_reviewer->'employer',p_reviewer->'office',p_reviewer->'worker',p_reviewer->'workerPerson',
        p_reviewer->'legacyStaff',p_reviewer->'bindingVersion',p_reviewer->'officeBindingVersion',p_reviewer->'modeVersion')
    and p.source_snapshot is not distinct from private.attendance_v2_schedule_source(
      p.organization_id,(p_reviewer->>'legacyStaff')::uuid,p.work_date),false);
end $$;

create function public.propose_attendance_v2_schedule(
  p_organization_id uuid,p_work_date date,p_grant_version bigint,p_source_pin text,p_expected_previous uuid default null
) returns text language plpgsql volatile security definer set search_path='' as $$
declare scope jsonb; s jsonb; t timestamptz; k uuid; h uuid;
begin
  t:=clock_timestamp();
  if not private.attendance_v2_schedule_browser(p_organization_id,t)
    or p_source_pin is null or length(p_source_pin)<>64 or p_source_pin!~'^[0-9a-f]{64}$' then return 'held'; end if;
  scope:=private.attendance_v2_schedule_grant(p_organization_id,p_grant_version,p_work_date,
    'attendance-schedule-propose',auth.uid(),t);
  if not private.attendance_v2_schedule_lock(p_organization_id,scope,p_work_date) then return 'held'; end if;
  t:=clock_timestamp();
  if scope is distinct from private.attendance_v2_schedule_grant(p_organization_id,p_grant_version,p_work_date,
    'attendance-schedule-propose',auth.uid(),t) then return 'held'; end if;
  s:=private.attendance_v2_schedule_source(p_organization_id,(scope->>'legacyStaff')::uuid,p_work_date);
  h:=private.attendance_v2_schedule_head(p_organization_id,scope,p_work_date);
  if not private.attendance_v2_schedule_successor(h,s) or h is distinct from p_expected_previous
    or private.attendance_v2_schedule_digest(s) is distinct from p_source_pin
    or (s->>'kind'='cancelled' and h is null)
    or exists(select 1 from private.attendance_v2_schedule_proposals q where q.proposal_id=h and q.source_snapshot=s)
    or exists(select 1 from private.attendance_v2_schedule_proposals q
      where (q.organization_id,q.employer_id,q.office_id,q.worker_id,q.work_date,q.mode_version)
        =(p_organization_id,(scope->>'employer')::uuid,(scope->>'office')::uuid,(scope->>'worker')::uuid,p_work_date,
          (scope->>'modeVersion')::bigint)
        and q.expires_at>t and q.binding_version=(scope->>'bindingVersion')::bigint
        and q.office_binding_version=(scope->>'officeBindingVersion')::bigint and q.source_snapshot=s
        and q.previous_proposal_id is not distinct from h
        and private.attendance_v2_schedule_grant(p_organization_id,q.proposer_grant_version,p_work_date,
          'attendance-schedule-propose',q.proposer_actor_id,t) is not null) then return 'held'; end if;
  insert into private.attendance_v2_schedule_proposals(organization_id,employer_id,office_id,worker_id,worker_person_id,work_date,
    binding_version,office_binding_version,mode_version,proposer_grant_version,proposer_actor_id,proposer_person_id,previous_proposal_id,
    source_snapshot,source_pin,proposed_at,expires_at)
  values(p_organization_id,(scope->>'employer')::uuid,(scope->>'office')::uuid,(scope->>'worker')::uuid,
    (scope->>'workerPerson')::uuid,p_work_date,(scope->>'bindingVersion')::bigint,(scope->>'officeBindingVersion')::bigint,
    (scope->>'modeVersion')::bigint,
    p_grant_version,auth.uid(),(scope->>'person')::uuid,h,s,p_source_pin,t,t+interval '30 minutes')
    returning proposal_id into k;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,outcome)
    values(p_organization_id,auth.uid(),'attendance_v2.schedule.proposed','attendance_v2_schedule_proposal',k::text,auth.jwt()->>'session_id','success');
  t:=clock_timestamp();
  if not private.attendance_v2_schedule_browser(p_organization_id,t)
    or scope is distinct from private.attendance_v2_schedule_grant(p_organization_id,p_grant_version,p_work_date,
      'attendance-schedule-propose',auth.uid(),t)
    or s is distinct from private.attendance_v2_schedule_source(p_organization_id,(scope->>'legacyStaff')::uuid,p_work_date)
    then raise check_violation; end if;
  return 'proposed';
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return 'held';
end $$;

create function public.confirm_attendance_v2_schedule(
  p_organization_id uuid,p_proposal_id uuid,p_review_id uuid,p_grant_version bigint,p_proof text
) returns text language plpgsql volatile security definer set search_path='' as $$
declare p private.attendance_v2_schedule_proposals%rowtype; scope jsonb; t timestamptz; claimed uuid;
begin
  t:=clock_timestamp();
  if not private.attendance_v2_schedule_browser(p_organization_id,t) then return 'held'; end if;
  select * into p from private.attendance_v2_schedule_proposals q where (q.organization_id,q.proposal_id,q.review_id)
    =(p_organization_id,p_proposal_id,p_review_id);
  if not found then return 'held'; end if;
  scope:=private.attendance_v2_schedule_grant(p_organization_id,p_grant_version,p.work_date,
    'attendance-schedule-confirm',auth.uid(),t);
  -- First prove scoped access without taking a V1 write lock for a guessed ID.
  if not private.attendance_v2_schedule_reviewable(p,scope,t)
    or not private.attendance_v2_schedule_lock(p_organization_id,scope,p.work_date) then return 'held'; end if;
  perform 1 from auth.users u where u.id=p.proposer_actor_id for share;
  perform 1 from public.organization_members u where (u.organization_id,u.user_id)=(p_organization_id,p.proposer_actor_id) for share;
  t:=clock_timestamp();
  if scope is distinct from private.attendance_v2_schedule_grant(p_organization_id,p_grant_version,p.work_date,
    'attendance-schedule-confirm',auth.uid(),t) or not private.attendance_v2_schedule_reviewable(p,scope,t)
    or not public.current_user_has_password()
    or not private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_organization_id,p_proposal_id,null,p_review_id,p_proof)
  then return 'held'; end if;
  t:=clock_timestamp();
  if not private.attendance_v2_schedule_browser(p_organization_id,t)
    or not private.attendance_v2_schedule_reviewable(p,scope,t)
    or scope is distinct from private.attendance_v2_schedule_grant(p_organization_id,p_grant_version,p.work_date,
      'attendance-schedule-confirm',auth.uid(),t)
  then raise check_violation; end if;
  insert into private.attendance_v2_schedule_versions(proposal_id,reviewer_grant_version,reviewer_actor_id,reviewer_person_id,confirmed_at)
    values(p_proposal_id,p_grant_version,auth.uid(),(scope->>'person')::uuid,t) returning proposal_id into claimed;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
    values(p_organization_id,auth.uid(),'attendance_v2.schedule.confirmed','attendance_v2_schedule_proposal',claimed::text,
      auth.jwt()->>'session_id',p_review_id::text,'success');
  t:=clock_timestamp();
  if t>=p.expires_at or not private.attendance_v2_schedule_browser(p_organization_id,t)
    or scope is distinct from private.attendance_v2_schedule_grant(p_organization_id,p_grant_version,p.work_date,
      'attendance-schedule-confirm',auth.uid(),t)
    or private.attendance_v2_schedule_grant(p_organization_id,p.proposer_grant_version,p.work_date,
      'attendance-schedule-propose',p.proposer_actor_id,t) is null
    or p.source_snapshot is distinct from private.attendance_v2_schedule_source(p_organization_id,(scope->>'legacyStaff')::uuid,p.work_date)
    or private.attendance_v2_schedule_head(p_organization_id,scope,p.work_date) is distinct from claimed
  then raise check_violation; end if;
  return 'confirmed';
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return 'held';
end $$;

-- Bounded exact-grant discovery. No browser-supplied employer/worker ID,
-- no V1/preset role fallback. Ambiguous parallel grants in the same action
-- lane prevent a partial or arbitrarily selected list.
create function private.attendance_v2_schedule_grants(
  p_org uuid,p_day date,p_at timestamptz
) returns table(grant_version bigint,operation text,work_date date)
language sql stable security invoker set search_path='' as $$
  with candidates as materialized (
    select g.version,g.operation,g.employer_id,b.office_id,b.staff_id,
      coalesce(p_day,greatest(g.scope_from,b.valid_from,least((p_at at time zone 'Asia/Tokyo')::date,
        least(g.scope_until,b.valid_until)-1))) work_date
    from private.attendance_v2_privilege_events g join private.attendance_v2_privilege_bindings b on b.version=g.binding_version
    join private.attendance_v2_office_controls c
      on (c.organization_id,c.mode,c.state_version)=(g.organization_id,'formal',g.mode_version)
    where g.organization_id=p_org and g.holder_actor_id=auth.uid()
      and g.operation in ('attendance-schedule-propose','attendance-schedule-confirm')
      and g.kind='grant' and g.relation='other' and g.active
      and (p_day is null or (p_day>=greatest(g.scope_from,b.valid_from) and p_day<least(g.scope_until,b.valid_until)))
      and greatest(g.scope_from,b.valid_from)<least(g.scope_until,b.valid_until)
      and (private.attendance_v2_privilege_current_event(g.version,p_at)).version=g.version
    order by g.version limit 65
  )
  select q.version,q.operation,q.work_date from candidates q
    where (select count(*) from candidates)<=64
      and private.attendance_v2_schedule_grant(p_org,q.version,q.work_date,q.operation,auth.uid(),p_at) is not null
      and (select count(*) from candidates z where (z.employer_id,z.office_id,z.staff_id,z.operation,z.work_date)=
        (q.employer_id,q.office_id,q.staff_id,q.operation,q.work_date))=1
$$;

create function public.read_attendance_v2_schedule_admission(p_organization_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare t timestamptz:=clock_timestamp(); g record; today date;
begin
  if not private.attendance_v2_schedule_browser(p_organization_id,t) then return null; end if;
  today:=(t at time zone 'Asia/Tokyo')::date;
  select * into g from private.attendance_v2_schedule_grants(p_organization_id,null,t) q
    order by abs(q.work_date-today),q.work_date,q.grant_version limit 1;
  if not found then return null; end if;
  t:=clock_timestamp();
  if not private.attendance_v2_schedule_browser(p_organization_id,t)
    or (t at time zone 'Asia/Tokyo')::date is distinct from today
    or not exists(select 1 from private.attendance_v2_schedule_grants(p_organization_id,g.work_date,t) q
      where (q.grant_version,q.operation)=(g.grant_version,g.operation))
  then return null; end if;
  return jsonb_build_object('day',to_char(g.work_date,'YYYY-MM-DD'));
end $$;

create function private.attendance_v2_schedule_workbench(p_org uuid,p_day date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  t timestamptz:=clock_timestamp(); selected record; scope jsonb; head uuid;
  c private.attendance_v2_schedule_proposals%rowtype; h private.attendance_v2_schedule_proposals%rowtype;
  v private.attendance_v2_schedule_versions%rowtype;
  source jsonb; r jsonb; cards jsonb:='[]'::jsonb; gids bigint[];
  begin_day date:=(t at time zone 'Asia/Tokyo')::date;
begin
  if p_day is null or p_day not between date '1000-01-01' and date '9999-12-30'
    or not private.attendance_v2_schedule_browser(p_org,t) then return null; end if;
  select array_agg(q.grant_version order by q.grant_version) into gids from private.attendance_v2_schedule_grants(p_org,p_day,t) q;
  if gids is null then return null; end if;
  for selected in select g.version,g.operation from private.attendance_v2_privilege_events g where g.version=any(gids)
    order by g.operation desc,g.version loop
    t:=clock_timestamp();
    scope:=private.attendance_v2_schedule_grant(p_org,selected.version,p_day,selected.operation,auth.uid(),t);
    if scope is null or not private.attendance_v2_schedule_browser(p_org,t) then return null; end if;
    head:=private.attendance_v2_schedule_head(p_org,scope,p_day);
    select * into h from private.attendance_v2_schedule_proposals x where x.proposal_id=head;
    select * into v from private.attendance_v2_schedule_versions x where x.proposal_id=head;
    source:=private.attendance_v2_schedule_source(p_org,(scope->>'legacyStaff')::uuid,p_day);
    -- Invisible, unconfirmed-incomplete and all-cancelled without an existing
    -- version aren't displayed as a usable record, or as zero worked hours.
    if source is null or (source->>'kind'='cancelled' and head is null) then continue; end if;
    if head is not null and h.worker_person_id is distinct from (scope->>'workerPerson')::uuid then return null; end if;
    select * into c from private.attendance_v2_schedule_proposals x where
      (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date,x.mode_version,x.binding_version,x.office_binding_version)
        =(p_org,(scope->>'employer')::uuid,(scope->>'office')::uuid,(scope->>'worker')::uuid,p_day,
          (scope->>'modeVersion')::bigint,(scope->>'bindingVersion')::bigint,(scope->>'officeBindingVersion')::bigint)
      and x.expires_at>t and x.previous_proposal_id is not distinct from head and x.source_snapshot=source
      and private.attendance_v2_schedule_grant(p_org,x.proposer_grant_version,p_day,
        'attendance-schedule-propose',x.proposer_actor_id,t) is not null
      order by x.proposed_at desc,x.proposal_id limit 1;
    r:=jsonb_build_object('grantVersion',selected.version,'workerLabel',scope->'workerLabel','officeLabel',scope->'officeLabel',
      'day',to_char(p_day,'YYYY-MM-DD'),'current',private.attendance_v2_schedule_projection(source),
      'previous',case when head is not null then jsonb_build_object('version',v.version,
        'plan',private.attendance_v2_schedule_projection(h.source_snapshot),'proposedAt',h.proposed_at,'confirmedAt',v.confirmed_at) end);
    if selected.operation='attendance-schedule-confirm' and private.attendance_v2_schedule_reviewable(c,scope,t) then
      r:=r||jsonb_build_object('action','confirm','proposalId',c.proposal_id,'reviewId',c.review_id,
        'proposedAt',c.proposed_at,'expiresAt',c.expires_at,'canReauthenticateWithPassword',public.current_user_has_password());
    elsif selected.operation='attendance-schedule-propose' and c.proposal_id is null
      and private.attendance_v2_schedule_successor(head,source)
      and (head is null or h.source_snapshot is distinct from source) then
      r:=r||jsonb_build_object('action','propose','sourcePin',private.attendance_v2_schedule_digest(source),'expectedPrevious',head);
    else
      r:=r||jsonb_build_object('action','none');
    end if;
    cards:=cards||jsonb_build_array(r);
  end loop;
  t:=clock_timestamp();
  if not private.attendance_v2_schedule_browser(p_org,t) or (t at time zone 'Asia/Tokyo')::date is distinct from begin_day
    or gids is distinct from (select array_agg(q.grant_version order by q.grant_version)
      from private.attendance_v2_schedule_grants(p_org,p_day,t) q) then return null; end if;
  return jsonb_build_object('day',to_char(p_day,'YYYY-MM-DD'),'cards',cards);
end $$;

create function public.read_attendance_v2_schedule_day(p_organization_id uuid,p_work_date date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare a jsonb;
begin
  a:=private.attendance_v2_schedule_workbench(p_organization_id,p_work_date);
  if a is null or a is distinct from private.attendance_v2_schedule_workbench(p_organization_id,p_work_date) then return null; end if;
  return a;
exception when serialization_failure or deadlock_detected then return null;
end $$;

revoke all on function private.attendance_v2_schedule_grant(uuid,bigint,date,text,uuid,timestamptz),
  private.attendance_v2_schedule_day_shift_ids(uuid,uuid,date),private.attendance_v2_schedule_source(uuid,uuid,date),
  private.attendance_v2_schedule_projection(jsonb),private.attendance_v2_schedule_digest(jsonb),
  private.attendance_v2_schedule_browser(uuid,timestamptz),private.attendance_v2_schedule_lock(uuid,jsonb,date),
  private.attendance_v2_schedule_head(uuid,jsonb,date),private.attendance_v2_schedule_successor(uuid,jsonb),
  private.attendance_v2_schedule_reviewable(private.attendance_v2_schedule_proposals,jsonb,timestamptz),
  private.attendance_v2_schedule_grants(uuid,date,timestamptz),private.attendance_v2_schedule_workbench(uuid,date),
  public.read_attendance_v2_schedule_admission(uuid),public.read_attendance_v2_schedule_day(uuid,date),
  public.propose_attendance_v2_schedule(uuid,date,bigint,text,uuid),public.confirm_attendance_v2_schedule(uuid,uuid,uuid,bigint,text)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_schedule_admission(uuid),
  public.read_attendance_v2_schedule_day(uuid,date),public.propose_attendance_v2_schedule(uuid,date,bigint,text,uuid),
  public.confirm_attendance_v2_schedule(uuid,uuid,uuid,bigint,text) to authenticated;
