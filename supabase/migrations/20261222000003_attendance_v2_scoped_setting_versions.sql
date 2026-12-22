-- #284 / #281 §9 Q07,Q08,Q12. Immutable, comparison-only setting evidence.
-- Empty by default, no runtime writers, no implied payroll/owner/self access.
create table private.attendance_v2_setting_view_grants (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_id uuid not null references auth.users(id) on delete cascade,
  membership_id uuid not null references public.organization_members(id) on delete cascade,
  axis text not null check (axis in ('employer-staff','employment-contract','payroll-contract',
    'contract-and-work-condition','workplace','permission-scope')),
  target_id uuid not null,
  item_key text not null check (item_key ~ '^[a-zA-Z][a-zA-Z0-9_.-]{0,79}$'),
  grant_version bigint not null check (grant_version between 1 and 9007199254740991),
  revoked_at timestamptz,
  primary key(organization_id,actor_id,axis,target_id,item_key)
);

create table private.attendance_v2_setting_versions (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  axis text not null check (axis in ('employer-staff','employment-contract','payroll-contract',
    'contract-and-work-condition','workplace','permission-scope')),
  target_id uuid not null,
  item_key text not null check (item_key ~ '^[a-zA-Z][a-zA-Z0-9_.-]{0,79}$'),
  version bigint not null check (version between 1 and 9007199254740991),
  covered_from date not null check (covered_from between date '0001-01-01' and date '9999-12-31'),
  covered_until date check (covered_until > covered_from and covered_until <= date '9999-12-31'),
  rule_version uuid not null,
  context_version uuid not null,
  value_kind text not null check (value_kind in ('integer','boolean','text')),
  allowed_layers text[] not null check (
    cardinality(allowed_layers) between 1 and 4 and array_ndims(allowed_layers)=1
      and array_position(allowed_layers,null) is null
      and allowed_layers <@ array['organization','workplace','group','staff']::text[]),
  expected_candidates integer not null check (expected_candidates between 0 and 500),
  expected_priorities integer not null check (expected_priorities between 0 and 500),
  sealed boolean not null default false,
  primary key(organization_id,axis,target_id,item_key,version)
);

create table private.attendance_v2_setting_heads (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  axis text not null check (axis in ('employer-staff','employment-contract','payroll-contract',
    'contract-and-work-condition','workplace','permission-scope')),
  target_id uuid not null,
  item_key text not null check (item_key ~ '^[a-zA-Z][a-zA-Z0-9_.-]{0,79}$'),
  version bigint,
  head_version bigint not null check (head_version between 1 and 9007199254740991),
  mode_version bigint not null check (mode_version between 1 and 9007199254740991),
  primary key(organization_id,axis,target_id,item_key),
  foreign key(organization_id,axis,target_id,item_key,version)
    references private.attendance_v2_setting_versions(organization_id,axis,target_id,item_key,version)
    on delete cascade
);

create table private.attendance_v2_setting_entries (
  organization_id uuid not null,
  axis text not null,
  target_id uuid not null,
  item_key text not null,
  version bigint not null,
  revision_id uuid not null,
  layer text not null check (layer in ('organization','workplace','group','staff')),
  source_id uuid not null,
  effective_from date not null check (effective_from between date '0001-01-01' and date '9999-12-31'),
  effective_until date check (effective_until > effective_from and effective_until <= date '9999-12-31'),
  behavior text not null check (behavior in ('set','inherit')),
  value_integer bigint check (value_integer between -9007199254740991 and 9007199254740991),
  value_boolean boolean,
  value_text text check (length(value_text) between 1 and 256 and value_text=btrim(value_text)),
  check (pg_catalog.num_nonnulls(value_integer,value_boolean,value_text) = case behavior when 'set' then 1 else 0 end),
  primary key(organization_id,axis,target_id,item_key,version,revision_id),
  foreign key(organization_id,axis,target_id,item_key,version)
    references private.attendance_v2_setting_versions(organization_id,axis,target_id,item_key,version)
    on delete cascade
);

create table private.attendance_v2_setting_group_priorities (
  organization_id uuid not null,
  axis text not null,
  target_id uuid not null,
  item_key text not null,
  version bigint not null,
  source_id uuid not null,
  standard_rank integer check (standard_rank >= 0),
  item_rank integer check (item_rank >= 0),
  primary key(organization_id,axis,target_id,item_key,version,source_id),
  foreign key(organization_id,axis,target_id,item_key,version)
    references private.attendance_v2_setting_versions(organization_id,axis,target_id,item_key,version)
    on delete cascade
);

create function private.assign_attendance_v2_setting_version()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='INSERT' then
    new.version := pg_catalog.nextval('private.attendance_v2_gate_version'::regclass);
    new.sealed := false;
  elsif old.sealed or not new.sealed
    or (pg_catalog.to_jsonb(new) - 'sealed') is distinct from (pg_catalog.to_jsonb(old) - 'sealed') then
    raise exception 'attendance_v2_setting_version_immutable' using errcode='23514';
  end if;
  return new;
end;
$$;
create function private.assign_attendance_v2_setting_head()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  new.head_version := pg_catalog.nextval('private.attendance_v2_gate_version'::regclass);
  return new;
end;
$$;
create function private.guard_attendance_v2_setting_child_write()
returns trigger language plpgsql security invoker set search_path='' as $$
declare
  item private.attendance_v2_setting_versions%rowtype;
begin
  if tg_op<>'INSERT' then
    raise exception 'attendance_v2_setting_child_immutable' using errcode='23514';
  end if;
  select * into item from private.attendance_v2_setting_versions v
    where (v.organization_id,v.axis,v.target_id,v.item_key,v.version)
      = (new.organization_id,new.axis,new.target_id,new.item_key,new.version) and not v.sealed
    for share;
  if not found then raise exception 'attendance_v2_setting_version_not_building' using errcode='23514'; end if;
  if tg_table_name='attendance_v2_setting_entries' then
    if not new.layer=any(item.allowed_layers) or (new.behavior='set' and (
      (item.value_kind='integer' and new.value_integer is null) or
      (item.value_kind='boolean' and new.value_boolean is null) or
      (item.value_kind='text' and new.value_text is null))) then
      raise exception 'attendance_v2_setting_bad_item_definition' using errcode='23514';
    end if;
  end if;
  return new;
end;
$$;

create trigger attendance_v2_setting_grant_revision before insert or update on private.attendance_v2_setting_view_grants
  for each row execute function private.assign_attendance_v2_grant_version();
create trigger attendance_v2_setting_version_revision before insert or update on private.attendance_v2_setting_versions
  for each row execute function private.assign_attendance_v2_setting_version();
create trigger attendance_v2_setting_head_revision before insert or update on private.attendance_v2_setting_heads
  for each row execute function private.assign_attendance_v2_setting_head();
create trigger attendance_v2_setting_entry_guard before insert or update on private.attendance_v2_setting_entries
  for each row execute function private.guard_attendance_v2_setting_child_write();
create trigger attendance_v2_setting_priority_guard before insert or update on private.attendance_v2_setting_group_priorities
  for each row execute function private.guard_attendance_v2_setting_child_write();

revoke all on function private.assign_attendance_v2_setting_version(),private.assign_attendance_v2_setting_head(),
  private.guard_attendance_v2_setting_child_write() from public,anon,authenticated,service_role,mcp_import;

alter table private.attendance_v2_setting_view_grants enable row level security;
alter table private.attendance_v2_setting_view_grants force row level security;
revoke all on table private.attendance_v2_setting_view_grants from public,anon,authenticated,service_role,mcp_import;
grant select (organization_id,actor_id,axis,target_id,item_key,grant_version)
  on private.attendance_v2_setting_view_grants to authenticated;

alter table private.attendance_v2_setting_versions enable row level security;
alter table private.attendance_v2_setting_versions force row level security;
revoke all on table private.attendance_v2_setting_versions from public,anon,authenticated,service_role,mcp_import;
grant select (organization_id,axis,target_id,item_key,version,covered_from,covered_until,rule_version,context_version,value_kind,allowed_layers,expected_candidates,expected_priorities,sealed)
  on private.attendance_v2_setting_versions to authenticated;

alter table private.attendance_v2_setting_heads enable row level security;
alter table private.attendance_v2_setting_heads force row level security;
revoke all on table private.attendance_v2_setting_heads from public,anon,authenticated,service_role,mcp_import;
grant select (organization_id,axis,target_id,item_key,version,head_version,mode_version)
  on private.attendance_v2_setting_heads to authenticated;

alter table private.attendance_v2_setting_entries enable row level security;
alter table private.attendance_v2_setting_entries force row level security;
revoke all on table private.attendance_v2_setting_entries from public,anon,authenticated,service_role,mcp_import;
grant select (organization_id,axis,target_id,item_key,version,revision_id,layer,source_id,effective_from,effective_until,behavior,value_integer,value_boolean,value_text)
  on private.attendance_v2_setting_entries to authenticated;

alter table private.attendance_v2_setting_group_priorities enable row level security;
alter table private.attendance_v2_setting_group_priorities force row level security;
revoke all on table private.attendance_v2_setting_group_priorities from public,anon,authenticated,service_role,mcp_import;
grant select (organization_id,axis,target_id,item_key,version,source_id,standard_rank,item_rank)
  on private.attendance_v2_setting_group_priorities to authenticated;

create policy attendance_v2_read_exact_setting_grant
on private.attendance_v2_setting_view_grants for select to authenticated using (
  actor_id=(select auth.uid()) and revoked_at is null
  and (select auth.role())='authenticated'
  and (select auth.jwt()->>'client_id') is null
  and (select private.is_session_active())
  and exists (select 1 from public.organization_members m
    where (m.id,m.organization_id,m.user_id)=(attendance_v2_setting_view_grants.membership_id,
      attendance_v2_setting_view_grants.organization_id,attendance_v2_setting_view_grants.actor_id))
  and exists (select 1 from public.organizations o
    where o.id=attendance_v2_setting_view_grants.organization_id and o.deleted_at is null)
);

-- Additive scope, without exposing/granting the self, salary, or writer operations.
create policy attendance_v2_read_setting_comparison_control
on private.attendance_v2_office_controls for select to authenticated using (
  mode='comparison' and exists (select 1 from private.attendance_v2_setting_view_grants g
    where g.organization_id=attendance_v2_office_controls.organization_id and g.actor_id=(select auth.uid()))
);

create policy attendance_v2_read_explicit_comparison_head
on private.attendance_v2_setting_heads for select to authenticated using (
  exists (select 1 from private.attendance_v2_office_controls c
    where c.organization_id=attendance_v2_setting_heads.organization_id and c.mode='comparison'
      and c.state_version=attendance_v2_setting_heads.mode_version)
  and exists (select 1 from private.attendance_v2_setting_view_grants g
    where (g.organization_id,g.axis,g.target_id,g.item_key)
      =(attendance_v2_setting_heads.organization_id,attendance_v2_setting_heads.axis,
        attendance_v2_setting_heads.target_id,attendance_v2_setting_heads.item_key)
      and g.actor_id=(select auth.uid()))
);

create policy attendance_v2_read_selected_setting_version
on private.attendance_v2_setting_versions for select to authenticated using (
  sealed and exists (select 1 from private.attendance_v2_setting_heads h
    where (h.organization_id,h.axis,h.target_id,h.item_key,h.version)
      =(attendance_v2_setting_versions.organization_id,attendance_v2_setting_versions.axis,
        attendance_v2_setting_versions.target_id,attendance_v2_setting_versions.item_key,attendance_v2_setting_versions.version))
);

create policy attendance_v2_read_selected_setting_entries
on private.attendance_v2_setting_entries for select to authenticated using (
  exists (select 1 from private.attendance_v2_setting_versions v
    where (v.organization_id,v.axis,v.target_id,v.item_key,v.version)
      =(attendance_v2_setting_entries.organization_id,attendance_v2_setting_entries.axis,
        attendance_v2_setting_entries.target_id,attendance_v2_setting_entries.item_key,attendance_v2_setting_entries.version))
);
create policy attendance_v2_read_selected_setting_priorities
on private.attendance_v2_setting_group_priorities for select to authenticated using (
  exists (select 1 from private.attendance_v2_setting_versions v
    where (v.organization_id,v.axis,v.target_id,v.item_key,v.version)
      =(attendance_v2_setting_group_priorities.organization_id,attendance_v2_setting_group_priorities.axis,
        attendance_v2_setting_group_priorities.target_id,attendance_v2_setting_group_priorities.item_key,attendance_v2_setting_group_priorities.version))
);

create function public.read_attendance_v2_setting_comparison_head(
  p_organization_id uuid,p_axis text,p_target_id uuid,p_item_key text,p_on_date date
) returns jsonb language sql stable security invoker set search_path='' as $$
select pg_catalog.jsonb_build_object(
  'organizationId',h.organization_id,'actorId',g.actor_id,'axis',h.axis,'targetId',h.target_id,'key',h.item_key,
  'onDate',pg_catalog.to_char(p_on_date,'YYYY-MM-DD'),'mode','comparison','modeVersion',h.mode_version,
  'grantVersion',g.grant_version,'headVersion',h.head_version,'version',v.version,
  'ruleVersion',v.rule_version,'contextVersion',v.context_version,
  'coverageFrom',pg_catalog.to_char(v.covered_from,'YYYY-MM-DD'),'coverageUntil',pg_catalog.to_char(v.covered_until,'YYYY-MM-DD'),
  'valueKind',v.value_kind,'allowedLayers',v.allowed_layers,
  'expectedCandidates',v.expected_candidates,'expectedPriorities',v.expected_priorities
)
from private.attendance_v2_setting_heads h
join private.attendance_v2_setting_versions v using (organization_id,axis,target_id,item_key,version)
join private.attendance_v2_setting_view_grants g using (organization_id,axis,target_id,item_key)
where h.organization_id=p_organization_id and h.axis=p_axis and h.target_id=p_target_id and h.item_key=p_item_key
  and g.actor_id=(select auth.uid())
  and p_on_date between date '0001-01-01' and date '9999-12-31'
  and p_on_date>=v.covered_from and (v.covered_until is null or p_on_date<v.covered_until)
  and v.expected_candidates=(select pg_catalog.count(*) from private.attendance_v2_setting_entries e
    where (e.organization_id,e.axis,e.target_id,e.item_key,e.version)
      =(h.organization_id,h.axis,h.target_id,h.item_key,h.version))
  and v.expected_priorities=(select pg_catalog.count(*) from private.attendance_v2_setting_group_priorities p
    where (p.organization_id,p.axis,p.target_id,p.item_key,p.version)
      =(h.organization_id,h.axis,h.target_id,h.item_key,h.version));
$$;

create function public.read_attendance_v2_setting_comparison_snapshot(
  p_organization_id uuid,p_axis text,p_target_id uuid,p_item_key text,p_on_date date
) returns jsonb language sql stable security invoker set search_path='' as $$
with own as materialized (
  select public.read_attendance_v2_setting_comparison_head(p_organization_id,p_axis,p_target_id,p_item_key,p_on_date) as f
)
select pg_catalog.jsonb_build_object('head',own.f,'entries',coalesce((
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'revisionId',e.revision_id,'layer',e.layer,'sourceId',e.source_id,
    'from',pg_catalog.to_char(e.effective_from,'YYYY-MM-DD'),'until',pg_catalog.to_char(e.effective_until,'YYYY-MM-DD'),
    'local',case e.behavior when 'inherit' then pg_catalog.jsonb_build_object('kind','inherit')
      else pg_catalog.jsonb_build_object('kind','set','value',coalesce(pg_catalog.to_jsonb(e.value_integer),
        pg_catalog.to_jsonb(e.value_boolean),pg_catalog.to_jsonb(e.value_text))) end
  ) order by e.revision_id)
  from private.attendance_v2_setting_entries e where (e.organization_id,e.axis,e.target_id,e.item_key,e.version)
    =(p_organization_id,p_axis,p_target_id,p_item_key,(own.f->>'version')::bigint)
),'[]'::jsonb),'priorities',coalesce((
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('sourceId',p.source_id,
    'standardRank',p.standard_rank,'itemRank',p.item_rank) order by p.source_id)
  from private.attendance_v2_setting_group_priorities p where (p.organization_id,p.axis,p.target_id,p.item_key,p.version)
    =(p_organization_id,p_axis,p_target_id,p_item_key,(own.f->>'version')::bigint)
),'[]'::jsonb)) from own where own.f is not null;
$$;

revoke all on function public.read_attendance_v2_setting_comparison_head(uuid,text,uuid,text,date),
  public.read_attendance_v2_setting_comparison_snapshot(uuid,text,uuid,text,date)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_setting_comparison_head(uuid,text,uuid,text,date),
  public.read_attendance_v2_setting_comparison_snapshot(uuid,text,uuid,text,date) to authenticated;

-- Internal screen navigation: exactly one already selected workspace. This
-- enumerates only the caller's explicit active view grants, never an employee
-- directory or arbitrary item search. The extra row is an overflow sentinel.
create function public.list_attendance_v2_setting_comparison_selections(p_organization_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
select case when pg_catalog.count(*)=0 then null else pg_catalog.jsonb_agg(
  pg_catalog.jsonb_build_object(
    'organizationId',g.organization_id,'actorId',g.actor_id,'modeVersion',g.state_version,
    'axis',g.axis,'targetId',g.target_id,'key',g.item_key,'grantVersion',g.grant_version,'headVersion',g.head_version
  ) order by g.axis,g.item_key,g.target_id
) end
from (
  select g.organization_id,g.actor_id,c.state_version,g.axis,g.item_key,g.target_id,g.grant_version,h.head_version
  from private.attendance_v2_setting_view_grants g
  join private.attendance_v2_office_controls c using (organization_id)
  left join private.attendance_v2_setting_heads h using (organization_id,axis,target_id,item_key)
  where g.organization_id=p_organization_id and g.actor_id=(select auth.uid()) and c.mode='comparison'
  order by g.axis,g.item_key,g.target_id
  limit 13
) g;
$$;
revoke all on function public.list_attendance_v2_setting_comparison_selections(uuid)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_setting_comparison_selections(uuid) to authenticated;
