-- #291. A V1 staff row's name and linked user can change together. The
-- immutable #201 grant is for a canonical person, not for whoever reuses
-- that row. Both #221 and #251 hold the employer lock and prove both
-- operator grants before checking this target, including on their rereads.
create function private.attendance_v2_month_close_subject_current(
  c private.attendance_v2_month_close_cases,p_today date
) returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare
  legacy uuid; actor uuid; person uuid; account bigint; identity_pin jsonb;
  t timestamptz:=pg_catalog.clock_timestamp();
begin
  if p_today is distinct from (t at time zone 'Asia/Tokyo')::date then return false; end if;
  -- Match this exact assignment and employment. Other employment or
  -- assignments in this employer do not invalidate an authorized ticket.
  select a.legacy_staff_id,s.user_id,w.person_id,u.version into strict legacy,actor,person,account
    from private.attendance_v2_privilege_bindings b
    join private.attendance_v2_identity_revisions a on
      (a.version,a.employer_id,a.staff_id,a.organization_id,a.kind,a.state)=
      (b.assignment_version,b.employer_id,b.staff_id,b.organization_id,'assignment','approved')
    join private.attendance_v2_identity_revisions e on
      (e.version,e.employer_id,e.staff_id,e.entity_id,e.kind,e.state)=
      (b.employment_version,b.employer_id,b.staff_id,a.employment_contract_id,'employment','approved')
    join private.attendance_v2_identity_staff w on (w.employer_id,w.staff_id)=(b.employer_id,b.staff_id)
    join public.staffs s on (s.organization_id,s.id)=(b.organization_id,a.legacy_staff_id)
    join lateral private.attendance_v2_identity_actor_account(b.employer_id,s.user_id,t,p_today) u
      on u.staff_id=b.staff_id
    where (b.version,b.organization_id,b.employer_id,b.office_id,b.staff_id,b.binding_kind)=
      (c.binding_version,c.organization_id,c.employer_id,c.office_id,c.worker_id,'worker')
      and s.deleted_at is null and s.archived_at is null
      and b.valid_from<=c.period_start and b.valid_until>=(c.period_start+interval '1 month')::date
      -- Where #330 supplied the binding, it also fixed the subject account.
      -- Do not require a #330 record for older approved bindings.
      and not exists(
        select 1 from private.attendance_v2_worker_binding_case_applications x
        join private.attendance_v2_worker_binding_cases r on r.case_id=x.case_id
        where x.binding_version=b.version and
          (r.action,r.worker_actor_id,r.worker_person_id,r.worker_id,r.assignment_version,r.employment_version)
          is distinct from ('issue'::text,s.user_id,w.person_id,b.staff_id,b.assignment_version,b.employment_version)
      );
  -- Keep the same lock order as #220. Recheck the exact V1 link after
  -- waiting on any concurrent edit and retain it through label use/write.
  perform 1 from auth.users u where u.id=actor for share;
  if not found then return false; end if;
  perform 1 from public.organization_members m
    where (m.organization_id,m.user_id)=(c.organization_id,actor) for share;
  if not found then return false; end if;
  perform 1 from public.staffs s where (s.organization_id,s.id,s.user_id)=(c.organization_id,legacy,actor)
    and s.deleted_at is null and s.archived_at is null for share;
  if not found then return false; end if;
  t:=pg_catalog.clock_timestamp();
  if p_today is distinct from (t at time zone 'Asia/Tokyo')::date
    or private.attendance_v2_ordinary_active_member(c.organization_id,actor,t) is distinct from true
    or private.attendance_v2_privilege_binding_is_current(c.binding_version,t) is distinct from true
  then return false; end if;
  identity_pin:=private.resolve_attendance_v2_identity_person_at(c.employer_id,c.worker_id,actor,t);
  return (identity_pin->'actorId',identity_pin->'personId',identity_pin->'accountVersion')
    is not distinct from (to_jsonb(actor),to_jsonb(person),to_jsonb(account));
exception when no_data_found or too_many_rows or data_exception then return false;
end $$;

-- Preserve the existing proofs, seal hashes and result shapes. The new
-- check only vetoes a missing, reassigned or otherwise inconsistent owner.
create or replace function private.attendance_v2_month_close_grants(c private.attendance_v2_month_close_cases)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare a jsonb; b jsonb; clock_at timestamptz; today date; month_end date;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' or auth.uid() is distinct from c.operator_id
    or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=c.employer_id for share;
  if not found then return null; end if;
  perform 1 from public.organizations o where o.id=c.organization_id and o.deleted_at is null for share;
  if not found then return null; end if;
  perform 1 from private.attendance_v2_office_controls m where (m.organization_id,m.state_version,m.mode)
    =(c.organization_id,c.mode_version,'formal') for share;
  if not found or not private.attendance_v2_privilege_lock_session() then return null; end if;
  -- Bind only this browser's selected organization. The two dedicated
  -- native grants below still determine whether this person can close.
  perform 1 from public.profiles p where p.id=auth.uid() and p.last_organization_id=c.organization_id
    and p.deleted_at is null for share;
  if not found then return null; end if;
  perform 1 from auth.users u where u.id=c.operator_id for share;
  if not found then return null; end if;
  perform 1 from public.organization_members g where (g.organization_id,g.user_id)=(c.organization_id,c.operator_id) for share;
  if not found then return null; end if;
  clock_at:=pg_catalog.clock_timestamp();
  today:=(clock_at at time zone 'Asia/Tokyo')::date;
  month_end:=(c.period_start+interval '1 month')::date;
  if month_end>today or not exists(select 1 from auth.users u where u.id=c.operator_id and u.deleted_at is null
    and (u.banned_until is null or u.banned_until<=clock_at)) then return null; end if;
  perform 1 from private.attendance_v2_privilege_bindings s where
    (s.version,s.organization_id,s.employer_id,s.office_id,s.staff_id,s.binding_kind)
      =(c.binding_version,c.organization_id,c.employer_id,c.office_id,c.worker_id,'worker');
  if not found or not private.attendance_v2_privilege_binding_is_current(c.binding_version,clock_at) then return null; end if;
  a:=private.attendance_v2_privilege_read_candidate(c.organization_id,c.employer_id,c.read_grant,c.binding_version,
    'attendance-view-detail','other',c.period_start,month_end,c.mode_version,today);
  b:=private.attendance_v2_privilege_read_candidate(c.organization_id,c.employer_id,c.finalize_grant,c.binding_version,
    'attendance-finalize','other',c.period_start,month_end,c.mode_version,today);
  if a is null or b is null
    or private.attendance_v2_month_close_subject_current(c,today) is distinct from true
    or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp())
    or (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date is distinct from today
    or a->'designationVersion' is distinct from b->'designationVersion' then return null; end if;
  return pg_catalog.jsonb_build_object('read',a,'finalize',b);
end $$;

create or replace function private.attendance_v2_month_revision_scope(
  c private.attendance_v2_month_close_cases,p_operation text
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare read_pin bigint; act_pin bigint; read_proof jsonb; act_proof jsonb; today date; finish date; n bigint;
begin
  if p_operation not in ('attendance-reopen','attendance-finalize') or not private.attendance_v2_manual_revision_browser(c.organization_id)
    then return null; end if;
  perform 1 from private.attendance_v2_office_controls m where
    (m.organization_id,m.state_version,m.mode)=(c.organization_id,c.mode_version,'formal') for share;
  if not found then return null; end if;
  today:=(pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date;
  finish:=(c.period_start+interval '1 month')::date;
  if finish>today then return null; end if;
  select count(*),min(g.version) into n,read_pin from private.attendance_v2_privilege_events g
    where (g.organization_id,g.employer_id,g.binding_version,g.holder_actor_id,g.kind,g.operation,g.relation)
      =(c.organization_id,c.employer_id,c.binding_version,auth.uid(),'grant','attendance-view-detail','other')
      and g.active and c.period_start>=g.scope_from and finish<=g.scope_until and today>=g.valid_from and today<g.valid_until
      and not exists(select 1 from private.attendance_v2_privilege_events x where x.replaces_version=g.version);
  if n<>1 then return null; end if;
  select count(*),min(g.version) into n,act_pin from private.attendance_v2_privilege_events g
    where (g.organization_id,g.employer_id,g.binding_version,g.holder_actor_id,g.kind,g.operation,g.relation)
      =(c.organization_id,c.employer_id,c.binding_version,auth.uid(),'grant',p_operation,'other')
      and g.active and c.period_start>=g.scope_from and finish<=g.scope_until and today>=g.valid_from and today<g.valid_until
      and not exists(select 1 from private.attendance_v2_privilege_events x where x.replaces_version=g.version);
  if n<>1 then return null; end if;
  read_proof:=private.attendance_v2_privilege_read_candidate(c.organization_id,c.employer_id,read_pin,c.binding_version,
    'attendance-view-detail','other',c.period_start,finish,c.mode_version,today);
  act_proof:=private.attendance_v2_privilege_read_candidate(c.organization_id,c.employer_id,act_pin,c.binding_version,
    p_operation,'other',c.period_start,finish,c.mode_version,today);
  if read_proof is null or act_proof is null
    or private.attendance_v2_month_close_subject_current(c,today) is distinct from true
    or read_proof->'designationVersion' is distinct from act_proof->'designationVersion'
    or (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date<>today
    or not private.attendance_v2_manual_revision_browser(c.organization_id) then return null; end if;
  return pg_catalog.jsonb_build_object('readVersion',read_pin,'actionVersion',act_pin,'readProof',read_proof,'actionProof',act_proof);
end $$;

revoke all on function private.attendance_v2_month_close_subject_current(private.attendance_v2_month_close_cases,date),
  private.attendance_v2_month_close_grants(private.attendance_v2_month_close_cases),
  private.attendance_v2_month_revision_scope(private.attendance_v2_month_close_cases,text)
  from public,anon,authenticated,service_role,mcp_import;
