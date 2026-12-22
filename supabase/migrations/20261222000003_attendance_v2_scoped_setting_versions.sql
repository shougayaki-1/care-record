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
  organization_id uuid not null references public.organizations(id) on delete restrict,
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
  -- No operator/writer exists in this change, and unclassified items are held.
  comparison_display text not null default 'held' check (comparison_display in ('held','approved-non-sensitive')),
  comparison_label text check (comparison_label in ('source-selection','schedule-rules','display-rules','effective-conditions')),
  check ((comparison_display='approved-non-sensitive')=(comparison_label is not null)),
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
  else
    -- The parent update owns its row lock. Child insert/delete both take a
    -- conflicting lock before changing rows, so the seal and counts agree.
    if new.expected_candidates<>(select pg_catalog.count(*) from private.attendance_v2_setting_entries e
        where (e.organization_id,e.axis,e.target_id,e.item_key,e.version)
          =(new.organization_id,new.axis,new.target_id,new.item_key,new.version))
      or new.expected_priorities<>(select pg_catalog.count(*) from private.attendance_v2_setting_group_priorities p
        where (p.organization_id,p.axis,p.target_id,p.item_key,p.version)
          =(new.organization_id,new.axis,new.target_id,new.item_key,new.version)) then
      raise exception 'attendance_v2_setting_version_incomplete' using errcode='23514';
    end if;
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

create function private.protect_attendance_v2_setting_history()
returns trigger language plpgsql security invoker set search_path='' as $$
declare
  version_is_sealed boolean;
begin
  if tg_op='TRUNCATE' then
    raise exception 'attendance_v2_setting_history_retained' using errcode='23514';
  end if;
  if tg_table_name='attendance_v2_setting_versions' then
    if old.sealed then raise exception 'attendance_v2_setting_history_retained' using errcode='23514'; end if;
  else
    -- Same locking order as child insertion. A privileged delete cannot
    -- observe an in-flight sealing update as still unsealed.
    select v.sealed into version_is_sealed from private.attendance_v2_setting_versions v
    where (v.organization_id,v.axis,v.target_id,v.item_key,v.version)
      =(old.organization_id,old.axis,old.target_id,old.item_key,old.version)
    for share;
    if version_is_sealed then raise exception 'attendance_v2_setting_history_retained' using errcode='23514'; end if;
  end if;
  return old;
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

create trigger attendance_v2_setting_versions_retain_delete
  before delete on private.attendance_v2_setting_versions for each row
  execute function private.protect_attendance_v2_setting_history();
create trigger attendance_v2_setting_versions_retain_truncate
  before truncate on private.attendance_v2_setting_versions for each statement
  execute function private.protect_attendance_v2_setting_history();
create trigger attendance_v2_setting_entries_retain_delete
  before delete on private.attendance_v2_setting_entries for each row
  execute function private.protect_attendance_v2_setting_history();
create trigger attendance_v2_setting_entries_retain_truncate
  before truncate on private.attendance_v2_setting_entries for each statement
  execute function private.protect_attendance_v2_setting_history();
create trigger attendance_v2_setting_group_priorities_retain_delete
  before delete on private.attendance_v2_setting_group_priorities for each row
  execute function private.protect_attendance_v2_setting_history();
create trigger attendance_v2_setting_group_priorities_retain_truncate
  before truncate on private.attendance_v2_setting_group_priorities for each statement
  execute function private.protect_attendance_v2_setting_history();

revoke all on function private.assign_attendance_v2_setting_version(),private.assign_attendance_v2_setting_head(),
  private.guard_attendance_v2_setting_child_write(), private.protect_attendance_v2_setting_history() from public,anon,authenticated,service_role,mcp_import;

alter table private.attendance_v2_setting_view_grants enable row level security;
alter table private.attendance_v2_setting_view_grants force row level security;
revoke all on table private.attendance_v2_setting_view_grants from public,anon,authenticated,service_role,mcp_import;
grant select (organization_id,actor_id,axis,target_id,item_key,grant_version)
  on private.attendance_v2_setting_view_grants to authenticated;

alter table private.attendance_v2_setting_versions enable row level security;
alter table private.attendance_v2_setting_versions force row level security;
revoke all on table private.attendance_v2_setting_versions from public,anon,authenticated,service_role,mcp_import;
grant select (organization_id,axis,target_id,item_key,version,covered_from,covered_until,value_kind,comparison_display,comparison_label,allowed_layers,expected_candidates,expected_priorities)
  on private.attendance_v2_setting_versions to authenticated;

alter table private.attendance_v2_setting_heads enable row level security;
alter table private.attendance_v2_setting_heads force row level security;
revoke all on table private.attendance_v2_setting_heads from public,anon,authenticated,service_role,mcp_import;
grant select (organization_id,axis,target_id,item_key,version,head_version,mode_version)
  on private.attendance_v2_setting_heads to authenticated;

alter table private.attendance_v2_setting_entries enable row level security;
alter table private.attendance_v2_setting_entries force row level security;
revoke all on table private.attendance_v2_setting_entries from public,anon,authenticated,service_role,mcp_import;
grant select (organization_id,axis,target_id,item_key,version,layer,source_id,effective_from,effective_until,behavior,value_integer,value_boolean)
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

-- The selector is an opaque, regenerated grant generation, not an internal
-- assignment/user ID. These facades are the only browser Data API signatures.
create function public.read_attendance_v2_setting_comparison_head(
  p_organization_id uuid,p_selection bigint,p_on_date date
) returns jsonb language sql stable security invoker set search_path='' as $$
select pg_catalog.jsonb_build_object(
  'organizationId',h.organization_id,'actorId',g.actor_id,'axis',h.axis,
  'label',case when v.axis='workplace' and v.comparison_display='approved-non-sensitive' and v.value_kind<>'text' then v.comparison_label end,
  'onDate',pg_catalog.to_char(p_on_date,'YYYY-MM-DD'),'mode','comparison','modeVersion',h.mode_version,
  'grantVersion',g.grant_version,'headVersion',h.head_version,'version',v.version
)
from private.attendance_v2_setting_heads h
join private.attendance_v2_setting_versions v using (organization_id,axis,target_id,item_key,version)
join private.attendance_v2_setting_view_grants g using (organization_id,axis,target_id,item_key)
where h.organization_id=p_organization_id and g.grant_version=p_selection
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

create function public.read_attendance_v2_setting_comparison_value(
  p_organization_id uuid,p_selection bigint,p_on_date date
) returns jsonb language sql stable security invoker set search_path='' as $$
with proof as materialized (
  select public.read_attendance_v2_setting_comparison_head(p_organization_id,p_selection,p_on_date) as f
), bundle as materialized (
  select v.organization_id,v.axis,v.target_id,v.item_key,v.version,v.value_kind,v.comparison_display,v.allowed_layers
  from proof
  join private.attendance_v2_setting_view_grants g on g.organization_id=p_organization_id
    and g.actor_id=(select auth.uid()) and g.grant_version=p_selection
  join private.attendance_v2_setting_versions v on (v.organization_id,v.axis,v.target_id,v.item_key,v.version)
    =(g.organization_id,g.axis,g.target_id,g.item_key,(proof.f->>'version')::bigint)
  where proof.f is not null
), candidates as materialized (
  select e.layer,e.source_id,e.effective_from,e.effective_until,e.behavior,
    case e.layer when 'staff' then 1 when 'group' then 2 when 'workplace' then 3 else 4 end as priority,
    coalesce(pg_catalog.to_jsonb(e.value_integer),pg_catalog.to_jsonb(e.value_boolean)) as val,
    coalesce(p.item_rank,p.standard_rank) as group_rank
  from bundle v
  join private.attendance_v2_setting_entries e using (organization_id,axis,target_id,item_key,version)
  left join private.attendance_v2_setting_group_priorities p using (organization_id,axis,target_id,item_key,version,source_id)
  where e.effective_from<=p_on_date and (e.effective_until is null or p_on_date<e.effective_until)
    and v.value_kind in ('integer','boolean')
    and v.axis='workplace' and v.comparison_display='approved-non-sensitive'
), highest_layer as (
  select min(priority) as priority from candidates where behavior='set'
), ranking as (
  select pg_catalog.count(*) as n,min(c.group_rank) as min_rank,
    pg_catalog.count(*) filter (where c.group_rank is null) as unranked,
    pg_catalog.count(distinct c.val) as different
  from candidates c join highest_layer h using (priority)
  where c.behavior='set'
), selected as materialized (
  select c.val,c.layer,c.effective_from,c.effective_until
  from candidates c join highest_layer h using (priority) cross join ranking k
  where c.behavior='set' and (c.layer<>'group' or k.n=1
    or (k.unranked>0 and k.different=1) or (k.unranked=0 and c.group_rank=k.min_rank))
), disposition as (
  select case
    when v.value_kind='text' or v.axis<>'workplace' or v.comparison_display<>'approved-non-sensitive' then 'projection-held'
    when cardinality(v.allowed_layers) <> (select pg_catalog.count(distinct x) from unnest(v.allowed_layers) x) then 'configuration-held'
    when exists(select 1 from candidates c where c.layer<>all(v.allowed_layers) or (c.behavior='set' and c.val is null))
      or exists(select 1 from candidates c group by c.layer,case when c.layer='group' then c.source_id else null end
        having pg_catalog.count(*)>1) then 'configuration-held'
    when h.priority is null then 'unset'
    when h.priority=2 and k.n>1 and k.unranked>0 and k.different>1 then 'priority-held'
    when pg_catalog.count(distinct s.val)>1 then 'priority-held'
    when pg_catalog.count(s.val)=0 then 'configuration-held'
    else 'comparison-only'
  end as state
  from bundle v cross join highest_layer h cross join ranking k left join selected s on true
  group by v.value_kind,v.axis,v.comparison_display,v.allowed_layers,h.priority,k.n,k.unranked,k.different
)
select pg_catalog.jsonb_build_object('head',proof.f,'state',d.state)||case d.state when 'comparison-only' then
  pg_catalog.jsonb_build_object('value',(select val from selected limit 1),'origins',(
    select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('layer',s.layer,
      'from',pg_catalog.to_char(s.effective_from,'YYYY-MM-DD'),
      'until',pg_catalog.to_char(s.effective_until,'YYYY-MM-DD'))
      order by s.layer,s.effective_from,s.effective_until)
    from (select distinct layer,effective_from,effective_until from selected) s
  )) else '{}'::jsonb end
from proof cross join disposition d where proof.f is not null;
$$;

revoke all on function public.read_attendance_v2_setting_comparison_head(uuid,bigint,date),
  public.read_attendance_v2_setting_comparison_value(uuid,bigint,date)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_setting_comparison_head(uuid,bigint,date),
  public.read_attendance_v2_setting_comparison_value(uuid,bigint,date) to authenticated;

-- Internal to the server screen, but safe even if invoked directly: does not
-- disclose assignment IDs, values, versions of source rows, or history.
create function public.list_attendance_v2_setting_comparison_selections(p_organization_id uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
select case when pg_catalog.count(*)=0 then null else pg_catalog.jsonb_agg(
  pg_catalog.jsonb_build_object(
    'organizationId',g.organization_id,'actorId',g.actor_id,'modeVersion',g.state_version,
    'axis',g.axis,'grantVersion',g.grant_version,'headVersion',g.head_version,'label',g.label
  ) order by g.axis,g.item_key,g.grant_version
) end
from (
  select g.organization_id,g.actor_id,c.state_version,g.axis,g.item_key,g.grant_version,h.head_version,
    case when v.axis='workplace' and v.comparison_display='approved-non-sensitive' and v.value_kind<>'text' then v.comparison_label end as label
  from private.attendance_v2_setting_view_grants g
  join private.attendance_v2_office_controls c using (organization_id)
  left join private.attendance_v2_setting_heads h using (organization_id,axis,target_id,item_key)
  left join private.attendance_v2_setting_versions v using (organization_id,axis,target_id,item_key,version)
  where g.organization_id=p_organization_id and g.actor_id=(select auth.uid()) and c.mode='comparison'
  order by g.axis,g.item_key,g.grant_version
  limit 13
) g;
$$;
revoke all on function public.list_attendance_v2_setting_comparison_selections(uuid)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_setting_comparison_selections(uuid) to authenticated;
