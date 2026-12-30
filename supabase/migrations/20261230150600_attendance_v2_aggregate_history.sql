-- #510 Final disclosure fence. Called only inside a trusted result transaction,
-- after session, grant, consent, fixed selection and snapshot verification.
-- No business result or read authority is returned by this function.
create table private.attendance_v2_aggregate_attempts (
  attempt_id uuid primary key default gen_random_uuid(),
  employer_id uuid not null references private.attendance_v2_identity_employers,
  organization_id uuid not null references public.organizations,
  actor_id uuid not null,
  channel text not null check (channel in ('web','api','mcp','job','cache','export')),
  release_id uuid not null,
  result_version bigint not null check (result_version > 0),
  allowed boolean not null,
  people uuid[] not null,
  check ((allowed and cardinality(people)>=2) or (not allowed and cardinality(people)=0)),
  recorded_at timestamptz not null default clock_timestamp()
);
alter table private.attendance_v2_aggregate_attempts enable row level security;
alter table private.attendance_v2_aggregate_attempts force row level security;
revoke all on private.attendance_v2_aggregate_attempts from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_aggregate_attempts before update or delete or truncate
  on private.attendance_v2_aggregate_attempts for each statement
  execute function private.attendance_v2_privilege_immutable();
create index attendance_v2_aggregate_history on private.attendance_v2_aggregate_attempts(employer_id) where allowed;

-- release_id binds immutable metric, period, inputs and dataset. Share the
-- history across actors, offices and channels. Never log rejected membership.
create function private.attendance_v2_reserve_aggregate(
  p_employer uuid,p_org uuid,p_channel text,p_release uuid,p_version bigint,
  p_people uuid[],p_minimum integer)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare
  actor uuid:=auth.uid(); canonical uuid[]; permitted boolean; attempt uuid;
begin
  if actor is null or current_setting('transaction_isolation')<>'read committed'
    or p_channel is null or p_channel not in ('web','api','mcp','job','cache','export')
    or p_release is null or p_version is null or p_version<1 then return false; end if;
  perform 1 from private.attendance_v2_identity_employers where employer_id=p_employer for update;
  if not found or not exists(select from private.attendance_v2_privilege_bindings b
    where b.employer_id=p_employer and b.organization_id=p_org and b.active)
    or not exists(select from public.organization_members m where m.organization_id=p_org and m.user_id=actor)
    then return false; end if;
  select array_agg(distinct s.person_id order by s.person_id) into canonical
    from private.attendance_v2_identity_staff s where s.employer_id=p_employer and s.person_id=any(p_people);
  permitted:=coalesce(p_minimum>=2 and array_ndims(p_people)=1
    and cardinality(canonical)=cardinality(p_people) and cardinality(canonical)>=p_minimum
    and not exists(select from private.attendance_v2_aggregate_attempts a
      where a.employer_id=p_employer and a.allowed and
      case when a.release_id=p_release then a.people<>canonical or a.result_version<>p_version
        else a.people && canonical end),false);
  insert into private.attendance_v2_aggregate_attempts
    (employer_id,organization_id,actor_id,channel,release_id,result_version,allowed,people)
    values(p_employer,p_org,actor,p_channel,p_release,p_version,permitted,
      case when permitted then canonical else '{}'::uuid[] end)
    returning attempt_id into attempt;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
    values(p_org,actor,'attendance_v2.aggregate.reserve','attendance_v2_aggregate',attempt::text,
      case when permitted then 'success' else 'failure' end);
  return permitted;
end$$;
revoke all on function private.attendance_v2_reserve_aggregate(uuid,uuid,text,uuid,bigint,uuid[],integer)
  from public,anon,authenticated,service_role,mcp_import;
