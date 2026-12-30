-- #306. A separately authorized former worker desk, bound to one #509
-- grant version. Its lifetime is neither the viewing nor the filing window.
-- The role approving a desk has no way to copy, select or change amounts.
create table private.attendance_v2_former_desks (
 desk_id uuid primary key default gen_random_uuid(),
 grant_version bigint not null unique references private.attendance_v2_identity_former_grants(version),
 payroll_enabled boolean not null default false,
 approved_by uuid not null, approval_basis uuid not null unique,
 authorized_from timestamptz not null, authorized_until timestamptz not null,
 check(isfinite(authorized_from) and isfinite(authorized_until) and authorized_from<authorized_until)
);
create table private.attendance_v2_former_contacts (
 receipt_id uuid primary key default gen_random_uuid(),
 desk_id uuid not null references private.attendance_v2_former_desks(desk_id),
 purpose text not null check(purpose in ('disclosure','inquiry','correction')),
 filed_on date not null,
 correction_version bigint unique references private.attendance_v2_identity_correction_requests(version),
 filed_at timestamptz not null,
 check((purpose='correction')=(correction_version is not null)),
 check(filed_on=(filed_at at time zone 'Asia/Tokyo')::date)
);
create unique index attendance_v2_former_contact_once on private.attendance_v2_former_contacts
  (desk_id,purpose,filed_on) where purpose in ('inquiry','disclosure');
do $$
declare t text;
begin
 foreach t in array array['attendance_v2_former_desks','attendance_v2_former_contacts'] loop
  execute format('alter table private.%I enable row level security',t);
  execute format('alter table private.%I force row level security',t);
  execute format('revoke all on private.%I from public,anon,authenticated,service_role,mcp_import',t);
  execute format('create trigger immutable_route before update or delete or truncate on private.%I
    for each statement execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end $$;

-- Do not admit any release here. Even the desk itself requires #509's
-- current actor, stopped business authority and a current ended employment.
create function private.attendance_v2_former_route(p_desk uuid,p_now timestamptz)
returns private.attendance_v2_identity_former_grants
language sql volatile security invoker set search_path='' as $$
 with dt as (select (p_now at time zone 'Asia/Tokyo')::date as today)
 select g.* from private.attendance_v2_former_desks d
 join private.attendance_v2_identity_former_grants g on g.version=d.grant_version
 join private.attendance_v2_office_controls m on m.organization_id=g.organization_id
 join public.organizations o on o.id=g.organization_id and o.deleted_at is null
 cross join dt
 where d.desk_id=p_desk and g.actor_id=auth.uid() and d.approved_by<>g.actor_id
  and d.authorized_from<=p_now and p_now<d.authorized_until
  and m.mode in ('formal','normal-stop') and g.granted_at<=p_now and g.revoked_at is null
  and g.first_former_date<=dt.today and g.business_revoked_at<=p_now
  and not exists (select from private.attendance_v2_identity_former_grants n
   where n.replaces_version=g.version and n.granted_at<=p_now)
  and private.attendance_v2_identity_grant_actor_valid(g.employer_id,g.staff_id,g.actor_id,g.account_version,
   g.actor_authority_version,p_now,dt.today)
  and exists(select from private.attendance_v2_identity_live_revisions(g.employer_id,g.staff_id,p_now) e
    where e.kind='employment' and e.version=g.ended_employment_version and e.effective_until=g.first_former_date)
  and not exists(select from private.attendance_v2_identity_live_revisions(g.employer_id,g.staff_id,p_now) e
    where e.kind='employment' and e.effective_from<=dt.today and (e.effective_until is null or e.effective_until>dt.today))
  and not exists(select from private.attendance_v2_identity_incident_state(g.employer_id,g.staff_id,
    g.first_former_date-1,dt.today+1,p_now) i where i.blocked)
  and private.attendance_v2_manual_initial_session_at(p_now)
$$;

-- The already-issued ledger remains the only source of the figures.
-- No amounts are supplied by the caller or stored in the former desk.
create function private.attendance_v2_former_statement(
 g private.attendance_v2_identity_former_grants,p_desk uuid,p_today date
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare item record; items jsonb:='[]'::jsonb; hidden boolean;
begin
 if not exists(select from private.attendance_v2_former_desks d where d.desk_id=p_desk
  and d.grant_version=g.version and d.payroll_enabled) then return items;end if;
 for item in
  select b.period_from,b.period_until,r.released_at,p.gross_yen,p.hourly_yen,p.worked_seconds,
    private.read_attendance_v2_former_entitlement(g.organization_id,g.employer_id,g.staff_id,
      g.actor_id,r.release_id,b.result_version) as access, r.version release_version,b.version basis_version
  from private.attendance_v2_identity_sealed_basis b
  join private.attendance_v2_identity_releases r on r.sealed_basis_version=b.version
  join private.attendance_v2_ordinary_payroll_results p on p.record_id=b.record_id
   and p.close_result_version=b.result_version and p.actor_id=b.finalized_actor_id
  join private.attendance_v2_ordinary_payroll_cases c on c.case_id=p.case_id
   and (c.organization_id,c.employer_id,c.staff_id,c.period_start,c.period_end,c.close_result_version,c.rate_version)
    =(b.organization_id,b.employer_id,b.staff_id,b.period_from,b.period_until,b.result_version,p.rate_version)
  join private.attendance_v2_month_close_artifacts a on a.result_version=p.close_result_version
   and (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.period_start,a.period_end_exclusive,a.mode_version)
    =(c.organization_id,c.employer_id,c.office_id,c.staff_id,c.period_start,c.period_end,c.mode_version)
  join private.attendance_v2_ordinary_payroll_releases l on l.case_id=c.case_id and l.actor_id=c.release_actor
  join private.attendance_v2_ordinary_payroll_issuances i on i.case_id=c.case_id and i.recorded_at<=r.released_at
  where (b.organization_id,b.employer_id,b.staff_id)=(g.organization_id,g.employer_id,g.staff_id)
   and r.kind='payroll-statement' and r.revoked_at is null and r.released_by<>g.actor_id
   and not exists(select from private.attendance_v2_ordinary_payroll_revisions v
    where v.previous_case_id=c.case_id or v.case_id=c.case_id)
  order by b.period_from desc,r.version desc
 loop
  if (item.access->>'grantVersion',item.access->>'releaseVersion',item.access->>'basisVersion',item.access->>'authorizationDate')
    is distinct from (g.version::text,item.release_version::text,item.basis_version::text,p_today::text)
   or p_today>=(item.access->>'untilExclusive')::date then continue;end if;
  if to_regclass('private.attendance_v2_own_payroll_visibility') is not null then
   execute 'select exists(select from (select enabled,recorded_at from private.attendance_v2_own_payroll_visibility
     where organization_id=$1 order by version desc limit 1) v where not v.enabled or $2<=v.recorded_at)'
    into hidden using g.organization_id,item.released_at;
   if hidden is distinct from false then continue;end if;
  end if;
  items:=items||jsonb_build_array(jsonb_build_object('from',item.period_from,'through',item.period_until-1,
    'lastDay',(item.access->>'untilExclusive')::date-1,'gross',item.gross_yen,'seconds',item.worked_seconds,'rate',item.hourly_yen));
 end loop;
 return items;
end$$;


-- A desk is an opaque per-grant receipt. No request accepts a worker,
-- membership, account, organization, grant, release or record identifier.
create function public.attendance_v2_former_desk(p_desk uuid default null,p_action text default null,p_day date default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 g private.attendance_v2_identity_former_grants%rowtype;
 t timestamptz; today date; output jsonb; receipt uuid; correction bigint; active boolean;
begin
 if current_setting('transaction_isolation')<>'read committed' or p_action is null
  or p_action not in ('list','view','disclosure','inquiry','correction')
  or (p_desk is null)<>(p_action='list') or (p_day is not null)<>(p_action='correction')
  or not private.attendance_v2_privilege_lock_session() then return null;end if;
 if p_action='list' then
  t:=clock_timestamp();
  return (select coalesce(jsonb_agg(d.desk_id order by d.authorized_from,d.desk_id),'[]'::jsonb)
   from private.attendance_v2_former_desks d
   join private.attendance_v2_identity_former_grants h on h.version=d.grant_version
   where h.actor_id=auth.uid() and (private.attendance_v2_former_route(d.desk_id,t)).version=h.version);
 end if;
 g:=private.attendance_v2_former_route(p_desk,clock_timestamp());
 if g.version is null then return null;end if;
 perform 1 from private.attendance_v2_office_controls m join public.organizations o on o.id=m.organization_id
  join auth.users u on u.id=auth.uid()
  where m.organization_id=g.organization_id for share of m,o,u;
 perform 1 from private.attendance_v2_identity_employers where employer_id=g.employer_id for no key update;
 perform 1 from private.attendance_v2_identity_staff where employer_id=g.employer_id and staff_id=g.staff_id for no key update;
 t:=clock_timestamp();
 today:=(t at time zone 'Asia/Tokyo')::date;
 if (private.attendance_v2_former_route(p_desk,t)).version is distinct from g.version
  or today<>(statement_timestamp() at time zone 'Asia/Tokyo')::date then return null;end if;
 active:=coalesce(today>=g.correction_from and today<g.correction_until,false);
 if p_action='view' then
  output:=jsonb_build_object('statements',private.attendance_v2_former_statement(g,p_desk,today),
   'correctionOpen',active);
 else
  if p_action='correction' then
   if not active or p_day>=g.first_former_date or not isfinite(p_day) then return null;end if;
   select version into correction from private.attendance_v2_identity_correction_requests r
    where r.grant_version=g.version and r.actor_id=auth.uid() and r.target_from=p_day and r.target_until=p_day+1
     and (r.submitted_at at time zone 'Asia/Tokyo')::date=today order by r.version desc limit 1;
   if correction is null then
    insert into private.attendance_v2_identity_correction_requests(
     request_id,organization_id,employer_id,staff_id,actor_id,grant_version,target_from,target_until,request_basis_id)
    values(gen_random_uuid(),g.organization_id,g.employer_id,g.staff_id,auth.uid(),g.version,p_day,p_day+1,g.correction_basis_id)
    returning version into correction;
   end if;
  end if;
  select receipt_id into receipt from private.attendance_v2_former_contacts f
   where f.desk_id=p_desk and f.filed_on=today and f.purpose=p_action and f.correction_version is not distinct from correction;
  if receipt is null then
   insert into private.attendance_v2_former_contacts(desk_id,purpose,filed_on,correction_version,filed_at)
    values(p_desk,p_action,today,correction,t) returning receipt_id into receipt;
  end if;
  output:=jsonb_build_object('receipt',receipt);
 end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
 values(g.organization_id,auth.uid(),'attendance_v2.former.'||p_action,'attendance_v2_former_desk',
  p_desk::text,auth.jwt()->>'session_id',gen_random_uuid()::text,'success','{}'::jsonb);
 t:=clock_timestamp();
 if (t at time zone 'Asia/Tokyo')::date<>today
  or (private.attendance_v2_former_route(p_desk,t)).version is distinct from g.version
  or (p_action='view' and private.attendance_v2_former_statement(g,p_desk,today) is distinct from output->'statements')
  then raise check_violation;end if;
 return output;
exception when check_violation or unique_violation or data_exception then return null;
end$$;

revoke all on function private.attendance_v2_former_route(uuid,timestamptz),
 private.attendance_v2_former_statement(private.attendance_v2_identity_former_grants,uuid,date),
 public.attendance_v2_former_desk(uuid,text,date) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.attendance_v2_former_desk(uuid,text,date) to authenticated;
