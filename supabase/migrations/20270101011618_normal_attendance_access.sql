-- #510 / #509. One office membership is the authority for each permission.
-- HR roles, names, worker links and payroll access never imply one another.
-- Keep historical decisions append-only even after a membership is removed.
create table private.attendance_office_settings (
  organization_id uuid not null references public.organizations,
  version bigint generated always as identity primary key,
  enabled boolean not null,
  manual_approval boolean not null,
  employer_id uuid check (employer_id = organization_id),
  recorded_by uuid not null,
  recorded_at timestamptz not null default clock_timestamp()
);
create index attendance_office_settings_latest on private.attendance_office_settings(organization_id, version desc);

create table private.attendance_groups (
  organization_id uuid not null references public.organizations,
  group_id uuid not null default gen_random_uuid(),
  name text not null check (length(name) between 1 and 60 and name=btrim(name) and name !~ '[[:cntrl:]]'),
  recorded_by uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key (organization_id,group_id),
  unique (organization_id,name)
);
create table private.attendance_staff_settings (
  organization_id uuid not null references public.organizations,
  staff_id uuid not null references public.staffs,
  version bigint generated always as identity primary key,
  employment_id uuid not null,
  starts_on date check (isfinite(starts_on)),
  ends_before date check (isfinite(ends_before)),
  excluded boolean not null,
  payroll_excluded boolean not null,
  group_id uuid,
  -- Record the actual binding at the approved end of employment. Never
  -- authorize a different user merely because they now have this staff ID.
  recipient_id uuid,
  binding_revision bigint not null,
  recorded_by uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  foreign key (organization_id,group_id) references private.attendance_groups,
  check (starts_on < ends_before)
);
create index attendance_staff_settings_latest on private.attendance_staff_settings(organization_id,staff_id,version desc);
create index attendance_staff_settings_employment on private.attendance_staff_settings(employment_id,version desc);

create table private.attendance_account_access (
  organization_id uuid not null references public.organizations,
  membership_id uuid not null,
  user_id uuid not null,
  version bigint generated always as identity primary key,
  permissions jsonb not null check (jsonb_typeof(permissions)='array'),
  reason text not null check (reason in ('edit','membership','employment')),
  recorded_by uuid,
  recorded_at timestamptz not null default clock_timestamp()
);
create index attendance_account_access_latest on private.attendance_account_access(organization_id,membership_id,version desc);

create table private.attendance_account_bindings (
  organization_id uuid not null,
  staff_id uuid not null,
  version bigint generated always as identity primary key,
  previous_id uuid,
  user_id uuid,
  initial_assignment boolean not null default false,
  recorded_by uuid,
  recorded_at timestamptz not null default clock_timestamp()
);
create index attendance_binding_latest on private.attendance_account_bindings(organization_id,staff_id,version desc);
create index attendance_binding_actor on private.attendance_account_bindings(organization_id,previous_id,version desc);

do $$
declare t text;
begin
  foreach t in array array['attendance_office_settings','attendance_groups','attendance_staff_settings',
    'attendance_account_access','attendance_account_bindings'] loop
    execute format('alter table private.%I enable row level security',t);
    execute format('alter table private.%I force row level security',t);
    execute format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',t);
    if t <> 'attendance_groups' then
      execute format('revoke all on sequence private.%I from public,anon,authenticated,service_role,mcp_import',t||'_version_seq');
    end if;
    execute format('create trigger immutable_history before update or delete or truncate on private.%I
      for each statement execute function private.attendance_v2_privilege_immutable()',t);
  end loop;
end $$;

create function private.attendance_enabled(p_org uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select coalesce((select enabled from private.attendance_office_settings
    where organization_id=p_org order by version desc limit 1),true)
$$;
create function private.attendance_manual_approval(p_org uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select coalesce((select manual_approval from private.attendance_office_settings
    where organization_id=p_org order by version desc limit 1),true)
$$;

-- One row per spell of employment. An amended spell does not resurrect a
-- superseded version or bridge a gap between two employments.
create function private.attendance_employments(p_org uuid,p_staff uuid)
returns setof private.attendance_staff_settings
language sql stable security invoker set search_path='' as $$
  select distinct on (employment_id) a.* from private.attendance_staff_settings a
  where (a.organization_id,a.staff_id)=(p_org,p_staff)
  order by employment_id,version desc
$$;

create function private.attendance_staff_scope(p_org uuid,p_staff uuid,p_day date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  s public.staffs;
  o private.attendance_office_settings;
  a private.attendance_staff_settings;
  g text;
  assigned record;
  employer uuid;
  worker uuid:=p_staff;
  eligible boolean;
  lo date;
  hi date;
  assignment_version bigint;
  at_time timestamptz:=statement_timestamp();
begin
  select * into s from public.staffs where organization_id=p_org and id=p_staff;
  if not found or p_day is null or not isfinite(p_day) then return null; end if;
  select * into o from private.attendance_office_settings where organization_id=p_org order by version desc limit 1;
  select * into a from private.attendance_employments(p_org,p_staff)
    order by (daterange(starts_on,ends_before,'[)') @> p_day) desc,version desc limit 1;
  if a.group_id is not null then
    select name into g from private.attendance_groups where (organization_id,group_id)=(p_org,a.group_id);
  end if;
  lo:=a.starts_on;
  hi:=a.ends_before;
  employer:=o.employer_id;
  -- A verified multi-office employment takes precedence over the local
  -- setting. Never infer a cross-office link from account, name or position.
  if exists(select from private.attendance_v2_identity_revisions r
     where r.kind='assignment' and r.organization_id=p_org and r.legacy_staff_id=p_staff) then
    select count(*) as n,(array_agg(r.employer_id))[1] as employer_id,
      (array_agg(r.staff_id))[1] as staff_id,max(r.version) as ver,
      max(greatest(r.effective_from,e.effective_from)) as starts_on,
      min(least(r.effective_until,e.effective_until)) as ends_before
      into assigned
    from private.attendance_v2_identity_revisions r
    join lateral private.attendance_v2_identity_live_revisions(r.employer_id,r.staff_id,at_time) e
      on e.kind='employment' and e.entity_id=r.employment_contract_id
    where r.kind='assignment' and r.organization_id=p_org and r.legacy_staff_id=p_staff
      and r.state='approved' and r.approved_at<=at_time
      and not exists (select from private.attendance_v2_identity_revisions n
        where n.replaces_version=r.version and n.approved_at<=at_time)
      and daterange(r.effective_from,r.effective_until,'[)') @> p_day
      and daterange(e.effective_from,e.effective_until,'[)') @> p_day
      and not (select blocked from private.attendance_v2_identity_incident_state(r.employer_id,r.staff_id,p_day,p_day+1,at_time));
    if assigned.n=1 then
      employer:=assigned.employer_id;
      worker:=assigned.staff_id;
      assignment_version:=assigned.ver;
      lo:=greatest(lo,assigned.starts_on);
      hi:=least(hi,assigned.ends_before);
    else
      employer:=null;
      worker:=null;
    end if;
  end if;
  eligible:=s.deleted_at is null and worker is not null and not coalesce(a.excluded,false)
    and (s.archived_at is null or hi is not null)
    and (lo is null or lo<=p_day) and (hi is null or hi>p_day);
  return jsonb_build_object('eligible',eligible,'payrollEligible',eligible and not coalesce(a.payroll_excluded,false),
    'employerId',employer,'workerId',worker,'from',lo,'until',hi,'employmentId',a.employment_id,
    'version',concat_ws('/',coalesce(a.version,0),coalesce(assignment_version,0),coalesce(employer::text,'-')),
    'assignmentVersion',assignment_version,'groupId',a.group_id,'groupName',g);
end $$;

-- Authorization changes and ordinary owner transfers use the same order:
-- organization, profile/membership, then the current Web session.
create function private.attendance_actor(p_org uuid)
returns public.organization_members language plpgsql volatile security invoker set search_path='' as $$
declare actor public.organization_members;
begin
  if auth.uid() is null or auth.jwt()->>'client_id' is not null
     or current_setting('transaction_isolation')<>'read committed'
     or not private.is_session_active_at_write() then
    raise exception 'attendance_denied' using errcode='42501';
  end if;
  perform 1 from public.organizations where id=p_org and deleted_at is null for share;
  if not found then raise exception 'attendance_denied' using errcode='42501'; end if;
  select m.* into actor from public.organization_members m
    join public.profiles p on p.id=m.user_id and p.deleted_at is null
    join auth.users u on u.id=m.user_id and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=clock_timestamp())
    where m.organization_id=p_org and m.user_id=auth.uid()
    for share of p,m,u;
  if not found then raise exception 'attendance_denied' using errcode='42501'; end if;
  perform 1 from public.user_session_activity where user_id=actor.user_id
    and auth_session_id=auth.jwt()->>'session_id' and revoked_at is null for share;
  if not found or not private.is_session_active_at_write() then
    raise exception 'attendance_denied' using errcode='42501';
  end if;
  return actor;
end $$;

-- The registered recipient and the current session are separate facts.
-- Re-linking the roster cannot transfer payroll or attendance history.
create function private.attendance_payee(p_org uuid,p_staff uuid,p_start date,p_end date)
returns uuid language plpgsql stable security invoker set search_path='' as $$
declare
  s public.staffs;
  e private.attendance_staff_settings;
  link private.attendance_account_bindings;
  today date:=(statement_timestamp() at time zone 'Asia/Tokyo')::date;
begin
  if p_start is null or p_end is null or p_start>=p_end then return null; end if;
  select * into s from public.staffs where (organization_id,id)=(p_org,p_staff) and deleted_at is null;
  if not found then return null; end if;
  select * into link from private.attendance_account_bindings
    where (organization_id,staff_id)=(p_org,p_staff) order by version desc limit 1;
  select * into e from private.attendance_employments(p_org,p_staff)
    where daterange(starts_on,ends_before,'[)') && daterange(p_start,p_end,'[)')
    order by version desc limit 1;
  if e.version is null and exists(select from private.attendance_staff_settings
    where (organization_id,staff_id)=(p_org,p_staff)) then return null; end if;
  -- A retroactive retirement may also shorten a previously open spell.
  -- A later link never establishes a recipient for that closed spell.
  if e.ends_before is not null and exists(select from private.attendance_account_bindings b
    where (b.organization_id,b.staff_id,b.version)=(p_org,p_staff,e.binding_revision)
      and (b.recorded_at at time zone 'Asia/Tokyo')::date>=e.ends_before)
    then return null; end if;
  if s.user_id is null then
    -- A removal alone never opens a former employee's window.
    if e.ends_before<=today and link.user_id is null and link.previous_id=e.recipient_id
      and (link.recorded_at at time zone 'Asia/Tokyo')::date>=e.ends_before
      and exists(select from private.attendance_staff_settings verified
        where (verified.employment_id,verified.recipient_id,verified.binding_revision)
          =(e.employment_id,e.recipient_id,e.binding_revision)
          and verified.recorded_at<=link.recorded_at
          and verified.ends_before<=(link.recorded_at at time zone 'Asia/Tokyo')::date)
      and not exists(select from private.attendance_account_bindings b
        where (b.organization_id,b.staff_id)=(p_org,p_staff) and b.version>e.binding_revision and b.version<link.version)
      then return e.recipient_id; end if;
    return null;
  end if;
  if link.version is not null and not link.initial_assignment and (e.binding_revision is distinct from link.version
     or e.recipient_id is distinct from s.user_id) then return null; end if;
  if e.ends_before<=today and e.recipient_id is distinct from s.user_id then return null; end if;
  return s.user_id;
end $$;

create function private.attendance_former(p_org uuid,p_staff uuid,p_recipient uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare
  e private.attendance_staff_settings;
  today date:=(clock_timestamp() at time zone 'Asia/Tokyo')::date;
begin
  if p_recipient is null or auth.uid() is distinct from p_recipient or auth.jwt()->>'client_id' is not null
    or not private.is_session_active_at_write() then return false; end if;
  perform 1 from public.organizations where id=p_org and deleted_at is null for share;
  if not found then return false; end if;
  perform 1 from public.profiles p join auth.users u on u.id=p.id
    where p.id=p_recipient and p.deleted_at is null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=clock_timestamp()) for share of p,u;
  if not found then return false; end if;
  perform 1 from public.staffs where organization_id=p_org and id=p_staff and deleted_at is null for share;
  if not found then return false; end if;
  select * into e from private.attendance_employments(p_org,p_staff)
    where recipient_id=p_recipient and (starts_on is null or starts_on<=today)
    order by ends_before desc nulls first limit 1;
  return coalesce(e.ends_before<=today and today<e.ends_before+90 and e.recipient_id=p_recipient
    and private.attendance_payee(p_org,p_staff,e.ends_before-1,e.ends_before)=p_recipient
    and private.is_session_active_at_write(),false);
end $$;

create function private.attendance_active_member(p_org uuid,p_user uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  -- Administrative accounts need no staff record. A deleted previous row
  -- must neither confer access nor override its active replacement.
  select not exists(select from public.staffs where (organization_id,user_id)=(p_org,p_user))
    or exists (
      select from public.staffs s
      left join lateral private.attendance_employments(p_org,s.id) e on true
      where (s.organization_id,s.user_id)=(p_org,p_user)
        and s.deleted_at is null and s.archived_at is null
        and daterange(e.starts_on,e.ends_before,'[)') @> (statement_timestamp() at time zone 'Asia/Tokyo')::date
    )
$$;

-- Resolve revocation on the effective day without a scheduler or mutation
-- of evidence. A grant from an earlier employment never resumes on rehire.
create function private.attendance_assignments(a private.attendance_account_access)
returns jsonb language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(g order by g),'[]'::jsonb)
  from jsonb_array_elements(a.permissions) g
  where (g->>'scope'<>'staff' or exists (
    select from public.staffs t where (t.organization_id,t.id)=(a.organization_id,(g->>'targetId')::uuid)
      and t.deleted_at is null))
    and not exists (
      select from public.staffs s
      cross join lateral private.attendance_employments(a.organization_id,s.id) e
      where (s.organization_id,s.user_id)=(a.organization_id,a.user_id) and s.deleted_at is null
        and e.ends_before>(a.recorded_at at time zone 'Asia/Tokyo')::date
        and e.ends_before<=(statement_timestamp() at time zone 'Asia/Tokyo')::date
    )
$$;

create function private.attendance_can(p_org uuid,p_staff uuid,p_action text)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare
  m public.organization_members;
  s public.staffs;
  grp uuid;
  grants jsonb;
  today date:=(clock_timestamp() at time zone 'Asia/Tokyo')::date;
begin
  if p_action is null or p_action not in ('owner','attendance','internal_approve','payroll_read','payroll_manage',
    'own','payroll_settings','work_settings') or auth.uid() is null or auth.jwt()->>'client_id' is not null
    or not private.is_session_active_at_write() then return false; end if;
  select * into m from public.organization_members where organization_id=p_org and user_id=auth.uid();
  if not found or not private.attendance_active_member(p_org,m.user_id) then return false; end if;
  if p_staff is not null then
    select * into s from public.staffs where organization_id=p_org and id=p_staff and deleted_at is null;
    if not found then return false; end if;
  end if;
  if p_action='own' then
    return coalesce(s.user_id=m.user_id and s.archived_at is null and
      private.attendance_payee(p_org,p_staff,today,today+1)=m.user_id,false);
  end if;
  if m.role='owner' then return true; end if;
  if p_action='owner' then return false; end if;
  if p_action in ('work_settings','payroll_settings') then
    return coalesce(private.has_management_permission(p_org,m.user_id,'organization') and
      private.attendance_can(p_org,null,case when p_action='work_settings' then 'attendance' else 'payroll_manage' end),false);
  end if;
  select private.attendance_assignments(a) into grants from private.attendance_account_access a
    where (a.organization_id,a.membership_id,a.user_id)=(p_org,m.id,m.user_id) order by a.version desc limit 1;
  if grants is null then return false; end if;
  if p_staff is not null then
    select group_id into grp from private.attendance_employments(p_org,p_staff)
      order by (daterange(starts_on,ends_before,'[)') @> today) desc,
        (starts_on is null or starts_on<=today) desc,version desc limit 1;
  end if;
  return exists (
    select from jsonb_array_elements(grants) g
    where (g->>'permission'=p_action or (p_action='payroll_read' and g->>'permission'='payroll_manage'))
      and (g->>'scope'='all' or (g->>'scope'='staff' and g->>'targetId'=p_staff::text)
        or (g->>'scope'='group' and g->>'targetId'=grp::text))
  );
end $$;

-- Clear prior explicit assignments on loss/change of membership. A later
-- demotion or re-joining with a new membership cannot restore old grants.
create function private.attendance_clear_access(p_org uuid,p_user uuid,p_reason text)
returns void language plpgsql security definer set search_path='' as $$
declare a private.attendance_account_access; v bigint;
begin
  select * into a from private.attendance_account_access where organization_id=p_org and user_id=p_user
    order by version desc limit 1;
  if not found or a.permissions='[]'::jsonb then return; end if;
  insert into private.attendance_account_access(organization_id,membership_id,user_id,permissions,reason,recorded_by)
    values(p_org,a.membership_id,p_user,'[]',p_reason,auth.uid()) returning version into v;
  insert into public.audit_events(organization_id,actor_id,session_id,action_type,resource_type,resource_id,outcome,details)
    values(p_org,auth.uid(),auth.jwt()->>'session_id','attendance.access.revoked','organization_member',a.membership_id::text,
      'success',jsonb_build_object('previous',a.version,'version',v,'reason',p_reason));
end $$;
create function private.attendance_membership_changed()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='DELETE' or (old.organization_id,old.user_id,old.role) is distinct from
      (new.organization_id,new.user_id,new.role) then
    perform private.attendance_clear_access(old.organization_id,old.user_id,'membership');
  end if;
  return null;
end $$;
create trigger attendance_membership_changed after delete or update of organization_id,user_id,role on public.organization_members
  for each row execute function private.attendance_membership_changed();

create function private.attendance_binding_changed()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if (old.user_id,old.organization_id,old.archived_at,old.deleted_at) is distinct from
      (new.user_id,new.organization_id,new.archived_at,new.deleted_at) then
    if old.user_id is not null and (new.archived_at is not null or new.deleted_at is not null
        or old.user_id is distinct from new.user_id or old.organization_id<>new.organization_id) then
      perform private.attendance_clear_access(old.organization_id,old.user_id,'employment');
    end if;
    if old.user_id is distinct from new.user_id or old.organization_id<>new.organization_id then
      -- A first assignment by the office owner (including the normal
      -- email-checked invitation) already identifies the recipient. Any
      -- previous binding makes the change a re-link, even after an unlink.
      insert into private.attendance_account_bindings(organization_id,staff_id,previous_id,user_id,recorded_by,initial_assignment)
      select new.organization_id,new.id,old.user_id,new.user_id,auth.uid(),
        old.user_id is null and new.user_id is not null and old.organization_id=new.organization_id
        and not exists(select from private.attendance_account_bindings b where b.staff_id=new.id)
        and not exists(select from private.attendance_staff_settings a where a.staff_id=new.id and a.recipient_id is not null)
        and exists(select from public.organization_members m
          where m.organization_id=new.organization_id and m.role='owner'
          and (m.user_id=auth.uid() or (auth.uid()=new.user_id and exists(
            select from public.invitations i where i.organization_id=new.organization_id
              and i.staff_id=new.id and i.created_by=m.user_id and not i.is_used and i.expires_at>now()
              and lower(i.email)=lower(auth.jwt()->>'email')))));
    end if;
  end if;
  return null;
end $$;
create trigger attendance_binding_changed after update of user_id,organization_id,archived_at,deleted_at on public.staffs
  for each row execute function private.attendance_binding_changed();

-- Only the owner can change a permission or a group membership that would
-- expand its scope. No amount, client or free text enters the audit payload.
create function private.attendance_settings_owner(p_org uuid)
returns void language plpgsql volatile security invoker set search_path='' as $$
begin
  if auth.uid() is null or not private.is_session_active_at_write() or auth.jwt()->>'client_id' is not null
    or not exists(select from public.organization_members where organization_id=p_org and user_id=auth.uid() and role='owner') then
    raise exception 'attendance_denied' using errcode='42501';
  end if;
  perform 1 from public.organizations where id=p_org and deleted_at is null for update;
  perform private.attendance_actor(p_org);
  if private.attendance_can(p_org,null,'owner') is not true then
    raise exception 'attendance_denied' using errcode='42501';
  end if;
end $$;

create function public.read_attendance_access(p_org uuid,p_staff uuid default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  actor public.organization_members;
  own_id uuid;
  access jsonb:='{}'::jsonb;
  allowed boolean;
  action text;
begin
  actor:=private.attendance_actor(p_org);
  select s.id into own_id from public.staffs s where organization_id=p_org and user_id=actor.user_id
    and s.deleted_at is null and s.archived_at is null and private.attendance_can(p_org,s.id,'own');
  foreach action in array array['owner','attendance','internal_approve','payroll_read','payroll_manage','work_settings','payroll_settings'] loop
    allowed:=private.attendance_can(p_org,p_staff,action);
    access:=access||jsonb_build_object(action,allowed);
  end loop;
  -- This is only a menu hint. The per-subject predicates remain authoritative.
  if p_staff is null and actor.role<>'owner' and private.attendance_active_member(p_org,actor.user_id) then
    access:=access||coalesce((select jsonb_object_agg('any_'||(x->>'permission'),true)
      from jsonb_array_elements((select private.attendance_assignments(a) from private.attendance_account_access a
        where (a.organization_id,a.membership_id,a.user_id)=(p_org,actor.id,actor.user_id)
        order by a.version desc limit 1)) x),'{}');
  end if;
  return access||jsonb_build_object('own',own_id is not null and (p_staff is null or p_staff=own_id),
    'staffId',own_id,'enabled',private.attendance_enabled(p_org),
    'manualApproval',private.attendance_manual_approval(p_org));
end $$;

create function public.read_attendance_settings(p_org uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare o private.attendance_office_settings;
begin
  perform private.attendance_actor(p_org);
  if not private.attendance_can(p_org,null,'owner') then
    raise exception 'attendance_denied' using errcode='42501';
  end if;
  select * into o from private.attendance_office_settings where organization_id=p_org order by version desc limit 1;
  return jsonb_build_object(
    'office',jsonb_build_object('version',coalesce(o.version,0),'enabled',coalesce(o.enabled,true),
      'manualApproval',coalesce(o.manual_approval,true),'employerConfirmed',o.employer_id is not null),
    'groups',coalesce((select jsonb_agg(jsonb_build_object('id',g.group_id,'name',g.name) order by g.name)
      from private.attendance_groups g where g.organization_id=p_org),'[]'),
    'staff',coalesce((select jsonb_agg(jsonb_build_object(
      'id',s.id,'name',s.name,'archived',s.archived_at is not null,'linked',s.user_id is not null,
      'memberId',(select m.id from public.organization_members m where (m.organization_id,m.user_id)=(p_org,s.user_id)),
      'bindingVersion',coalesce(b.version,0),'periods',periods.entries) || (periods.entries->0)
      order by s.sort_order,s.name,s.id)
      from public.staffs s
      left join lateral (select version,initial_assignment from private.attendance_account_bindings x
        where (x.organization_id,x.staff_id)=(p_org,s.id) order by version desc limit 1) b on true
      cross join lateral (
        -- Select today's employment by default. A scheduled rehire must
        -- neither hide nor silently absorb edits to the current period.
        select jsonb_agg(jsonb_build_object(
          'employmentId',a.employment_id,'version',coalesce(a.version,0),'groupId',a.group_id,
          'startsOn',a.starts_on,'endsBefore',a.ends_before,'excluded',coalesce(a.excluded,false),
          'payrollExcluded',coalesce(a.payroll_excluded,false),
          'formerBinding',coalesce(a.ends_before<=j.today and a.recipient_id is distinct from s.user_id,false),
          'needsConfirmation',s.user_id is not null
            and b.version is not null and not b.initial_assignment
            and (a.binding_revision is distinct from b.version or a.recipient_id is distinct from s.user_id))
          order by (daterange(a.starts_on,a.ends_before,'[)') @> j.today) desc,
            (a.starts_on is null or a.starts_on<=j.today) desc, a.starts_on desc nulls last) entries
        from (select (statement_timestamp() at time zone 'Asia/Tokyo')::date as today) j
        left join private.attendance_employments(p_org,s.id) a on true
      ) periods
      where s.organization_id=p_org and s.deleted_at is null),'[]'),
    'members',coalesce((select jsonb_agg(jsonb_build_object(
      'id',m.id,'name',coalesce(p.name,'名称未登録'),'owner',m.role='owner',
      'available',p.deleted_at is null and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp())
        and private.attendance_active_member(p_org,m.user_id),
      'version',coalesce(a.version,0),'permissions',private.attendance_assignments(a))
      order by p.name,m.id) from public.organization_members m
      join public.profiles p on p.id=m.user_id join auth.users u on u.id=m.user_id
      left join lateral (select * from private.attendance_account_access x
        where (x.organization_id,x.membership_id,x.user_id)=(p_org,m.id,m.user_id) order by version desc limit 1) a on true
      where m.organization_id=p_org),'[]')
  );
end $$;

create function public.set_attendance_permissions(p_org uuid,p_member uuid,p_version bigint,p_permissions jsonb)
returns bigint language plpgsql volatile security definer set search_path='' as $$
declare
  target public.organization_members;
  prior private.attendance_account_access;
  next_version bigint;
  item jsonb;
  new_grants jsonb;
begin
  perform private.attendance_settings_owner(p_org);
  select * into target from public.organization_members
    where id=p_member and organization_id=p_org and role='member' and user_id<>auth.uid() for update;
  if not found then raise exception 'attendance_denied' using errcode='42501'; end if;
  if jsonb_typeof(p_permissions) is distinct from 'array' or jsonb_array_length(p_permissions)>500
     or octet_length(p_permissions::text)>65536 then raise exception 'invalid_scope' using errcode='22023'; end if;
  if p_permissions<>'[]' then
    perform 1 from public.profiles p join auth.users u on u.id=p.id where p.id=target.user_id
       and p.deleted_at is null and u.deleted_at is null and (u.banned_until is null or u.banned_until<=clock_timestamp())
       for share of p,u;
    if not found or not private.attendance_active_member(p_org,target.user_id) then
       raise exception 'attendance_denied' using errcode='42501'; end if;
  end if;
  for item in select value from jsonb_array_elements(p_permissions) loop
    if jsonb_typeof(item) is distinct from 'object' or not (item ?& array['permission','scope','targetId'])
       or item-array['permission','scope','targetId']<>'{}'
       or coalesce(item->>'permission','') not in ('attendance','internal_approve','payroll_read','payroll_manage')
       or not coalesce(case item->>'scope'
        when 'all' then item->'targetId'='null'
        when 'staff' then exists(select from public.staffs s
          where s.organization_id=p_org and s.id::text=item->>'targetId' and s.deleted_at is null)
        when 'group' then exists(select from private.attendance_groups g
          where g.organization_id=p_org and g.group_id::text=item->>'targetId')
        else false end,false)
       then raise exception 'invalid_scope' using errcode='22023'; end if;
  end loop;
  select coalesce(jsonb_agg(distinct value order by value),'[]') into new_grants from jsonb_array_elements(p_permissions);
  select * into prior from private.attendance_account_access
    where (organization_id,membership_id,user_id)=(p_org,p_member,target.user_id) order by version desc limit 1;
  if p_version is distinct from coalesce(prior.version,0) then raise exception 'attendance_changed' using errcode='40001'; end if;
  if private.attendance_assignments(prior)=new_grants and coalesce(prior.permissions,'[]')=new_grants
    then return p_version; end if;
  if not private.is_session_active_at_write() then raise exception 'attendance_denied' using errcode='42501'; end if;
  insert into private.attendance_account_access(organization_id,membership_id,user_id,permissions,reason,recorded_by)
    values(p_org,p_member,target.user_id,new_grants,'edit',auth.uid()) returning version into next_version;
  insert into public.audit_events(organization_id,actor_id,session_id,action_type,resource_type,resource_id,outcome,details)
    values(p_org,auth.uid(),auth.jwt()->>'session_id','attendance.access.changed','organization_member',p_member::text,
      'success',jsonb_build_object('previous',p_version,'version',next_version));
  return next_version;
end $$;

create function public.set_attendance_office(p_org uuid,p_version bigint,p_enabled boolean,p_manual_approval boolean,p_confirm_employer boolean)
returns bigint language plpgsql volatile security definer set search_path='' as $$
declare prior private.attendance_office_settings; next_version bigint;
begin
  perform private.attendance_settings_owner(p_org);
  if num_nonnulls(p_enabled,p_manual_approval,p_confirm_employer)<>3 then
    raise exception 'invalid_office' using errcode='22023'; end if;
  select * into prior from private.attendance_office_settings where organization_id=p_org order by version desc limit 1;
  if p_version is distinct from coalesce(prior.version,0) then raise exception 'attendance_changed' using errcode='40001'; end if;
  if (coalesce(prior.enabled,true),coalesce(prior.manual_approval,true),prior.employer_id is not null)
    =(p_enabled,p_manual_approval,p_confirm_employer) then return p_version; end if;
  insert into private.attendance_office_settings(organization_id,enabled,manual_approval,employer_id,recorded_by)
    values(p_org,p_enabled,p_manual_approval,case when p_confirm_employer then p_org end,auth.uid()) returning version into next_version;
  insert into public.audit_events(organization_id,actor_id,session_id,action_type,resource_type,resource_id,outcome,details)
    values(p_org,auth.uid(),auth.jwt()->>'session_id','attendance.office.changed','organization',p_org::text,
      'success',jsonb_build_object('previous',p_version,'version',next_version,'enabled',p_enabled));
  return next_version;
end $$;

create function public.create_attendance_group(p_org uuid,p_name text)
returns uuid language plpgsql volatile security definer set search_path='' as $$
declare id uuid;
begin
  perform private.attendance_settings_owner(p_org);
  select group_id into id from private.attendance_groups where organization_id=p_org and name=btrim(p_name);
  if found then return id; end if;
  insert into private.attendance_groups(organization_id,name,recorded_by)
    values(p_org,btrim(p_name),auth.uid()) returning group_id into id;
  insert into public.audit_events(organization_id,actor_id,session_id,action_type,resource_type,resource_id,outcome)
    values(p_org,auth.uid(),auth.jwt()->>'session_id','attendance.group.created','attendance_group',id::text,'success');
  return id;
end $$;

create function public.set_attendance_staff(
  p_org uuid,p_staff uuid,p_version bigint,p_binding_version bigint,p_starts_on date,p_ends_before date,
  p_group uuid,p_excluded boolean,p_payroll_excluded boolean,p_confirm_binding boolean,p_rehire boolean
) returns bigint language plpgsql volatile security definer set search_path='' as $$
declare
  s public.staffs;
  prior private.attendance_staff_settings;
  employment uuid;
  next_version bigint;
  binding bigint;
  saved_binding bigint;
  keep_recipient boolean;
  recipient uuid;
  today date:=(clock_timestamp() at time zone 'Asia/Tokyo')::date;
begin
  perform private.attendance_settings_owner(p_org);
  select * into s from public.staffs where (organization_id,id)=(p_org,p_staff) and deleted_at is null for update;
  if not found then raise exception 'attendance_denied' using errcode='42501'; end if;
  -- Version pins a specific still-current spell, including a future one.
  -- Lock the roster above before resolving it. Version zero can create
  -- only the very first spell. A superseded version is never editable.
  select * into prior from private.attendance_employments(p_org,p_staff) x
    where x.version=p_version or p_version=0 limit 1;
  select coalesce(max(version),0) into binding from private.attendance_account_bindings
    where (organization_id,staff_id)=(p_org,p_staff);
  if p_version is distinct from coalesce(prior.version,0) or p_binding_version is distinct from binding then
    raise exception 'attendance_changed' using errcode='40001'; end if;
  if num_nonnulls(p_excluded,p_payroll_excluded,p_confirm_binding,p_rehire)<>4
    or p_starts_on>=p_ends_before or not isfinite(p_starts_on) or not isfinite(p_ends_before)
    or (p_group is not null and not exists(select from private.attendance_groups
      where (organization_id,group_id)=(p_org,p_group)))
    or (p_rehire and (prior.ends_before is null or p_starts_on is null or prior.ends_before>p_starts_on
      or exists(select from private.attendance_employments(p_org,p_staff) x where x.starts_on>=prior.ends_before)))
    then raise exception 'invalid_employment' using errcode='22023'; end if;
  employment:=case when prior.version is null or p_rehire then gen_random_uuid() else prior.employment_id end;
  if exists(select from private.attendance_employments(p_org,p_staff) e where e.employment_id<>employment
    and daterange(e.starts_on,e.ends_before,'[)') && daterange(p_starts_on,p_ends_before,'[)')) then
    raise exception 'invalid_employment' using errcode='22023'; end if;
  -- An account confirmation belongs to the active or new employment.
  -- Amending a completed spell cannot attach it to a later account, even
  -- if the caller submits a confirmation together with the amendment.
  keep_recipient:=not p_rehire and prior.version is not null
    and (coalesce(prior.ends_before<=today,false) or coalesce(p_ends_before<=today,false))
    and (prior.recipient_id is distinct from s.user_id or s.user_id is null)
    -- The first verified roster link may follow the HR entry. Preserve that
    -- link on retirement only if it was established during this spell.
    and not (prior.recipient_id is null and s.user_id is not null and exists(
      select from private.attendance_account_bindings b
      where (b.organization_id,b.staff_id,b.version,b.user_id)=(p_org,p_staff,binding,s.user_id)
        -- The corrected interval is authoritative. A mistaken earlier
        -- termination must not permanently disqualify a verified first link.
        and b.initial_assignment
        and daterange(p_starts_on,p_ends_before,'[)') @> (b.recorded_at at time zone 'Asia/Tokyo')::date));
  if keep_recipient and prior.ends_before<=today and (p_ends_before is null or p_ends_before>today)
    and prior.recipient_id is not null and s.user_id is not null then
    raise exception 'invalid_employment' using errcode='22023';
  end if;
  if not keep_recipient and s.user_id is not null and binding>0
     and not exists(select from private.attendance_account_bindings b where b.version=binding and b.initial_assignment)
     and (prior.binding_revision is distinct from binding or
     prior.recipient_id is distinct from s.user_id) and not p_confirm_binding then
    raise exception 'confirm_binding' using errcode='22023';
  end if;
  recipient:=s.user_id;
  if recipient is not null and not exists(select from public.organization_members
      where organization_id=p_org and user_id=recipient) then
    recipient:=null;
  end if;
  saved_binding:=binding;
  if keep_recipient then
    -- Editing the group or exclusion does not reinterpret a past recipient.
    -- Payee checks still require an authorized binding before the unlink.
    recipient:=prior.recipient_id;
    saved_binding:=prior.binding_revision;
  end if;
  if recipient is not null and p_ends_before is not null and exists(
    select from private.attendance_account_bindings b
    where (b.organization_id,b.staff_id,b.version)=(p_org,p_staff,saved_binding)
      and (b.recorded_at at time zone 'Asia/Tokyo')::date>=p_ends_before) then
    recipient:=null;
  end if;
  if prior.version is not null and (prior.employment_id,prior.starts_on,prior.ends_before,prior.group_id,
    prior.excluded,prior.payroll_excluded,prior.binding_revision,prior.recipient_id)
    is not distinct from (employment,p_starts_on,p_ends_before,p_group,p_excluded,p_payroll_excluded,saved_binding,recipient)
    then return prior.version; end if;
  if not private.is_session_active_at_write() then raise exception 'attendance_denied' using errcode='42501'; end if;
  insert into private.attendance_staff_settings(organization_id,staff_id,employment_id,starts_on,ends_before,
    excluded,payroll_excluded,group_id,recipient_id,binding_revision,recorded_by)
    values(p_org,p_staff,employment,p_starts_on,p_ends_before,p_excluded,p_payroll_excluded,p_group,recipient,saved_binding,auth.uid())
    returning version into next_version;
  if (p_ends_before<=today or prior.ends_before<=today) and s.user_id is not null
     and not exists(select from private.attendance_employments(p_org,p_staff) t
       where t.employment_id<>employment and daterange(t.starts_on,t.ends_before,'[)') @> today) then
    perform private.attendance_clear_access(p_org,s.user_id,'employment');
  end if;
  insert into public.audit_events(organization_id,actor_id,session_id,action_type,resource_type,resource_id,outcome,details)
    values(p_org,auth.uid(),auth.jwt()->>'session_id','attendance.staff.changed','staff',p_staff::text,
      'success',jsonb_build_object('previous',p_version,'version',next_version,'relinked',p_confirm_binding and not keep_recipient,'rehire',p_rehire));
  return next_version;
end $$;

do $$
declare f regprocedure;
begin
  foreach f in array array[
    'private.attendance_actor(uuid)'::regprocedure,
    'private.attendance_enabled(uuid)'::regprocedure,
    'private.attendance_manual_approval(uuid)'::regprocedure,
    'private.attendance_employments(uuid,uuid)'::regprocedure,
    'private.attendance_staff_scope(uuid,uuid,date)'::regprocedure,
    'private.attendance_payee(uuid,uuid,date,date)'::regprocedure,
    'private.attendance_former(uuid,uuid,uuid)'::regprocedure,
    'private.attendance_active_member(uuid,uuid)'::regprocedure,
    'private.attendance_assignments(private.attendance_account_access)'::regprocedure,
    'private.attendance_can(uuid,uuid,text)'::regprocedure,
    'private.attendance_clear_access(uuid,uuid,text)'::regprocedure,
    'private.attendance_membership_changed()'::regprocedure,
    'private.attendance_binding_changed()'::regprocedure,
    'private.attendance_settings_owner(uuid)'::regprocedure
  ] loop
    execute format('revoke all on function %s from public,anon,authenticated,service_role,mcp_import',f);
  end loop;
  foreach f in array array[
    'public.read_attendance_access(uuid,uuid)'::regprocedure,
    'public.read_attendance_settings(uuid)'::regprocedure,
    'public.set_attendance_permissions(uuid,uuid,bigint,jsonb)'::regprocedure,
    'public.set_attendance_office(uuid,bigint,boolean,boolean,boolean)'::regprocedure,
    'public.create_attendance_group(uuid,text)'::regprocedure,
    'public.set_attendance_staff(uuid,uuid,bigint,bigint,date,date,uuid,boolean,boolean,boolean,boolean)'::regprocedure
  ] loop
    execute format('revoke all on function %s from public,anon,authenticated,service_role,mcp_import',f);
    execute format('grant execute on function %s to authenticated',f);
  end loop;
end $$;
