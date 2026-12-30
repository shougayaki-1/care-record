-- #510 / #303. The four evidence grants use the protected worker binding.
-- They confer no payroll amount authority. Require an exact, independently
-- reviewed intake. The payroll binding remains mandatory for all money
-- operations and is rechecked separately when valuing a confirmed claim.
create function private.attendance_v2_allocation_grant_scope(
  g private.attendance_v2_privilege_events, p_at timestamptz
) returns boolean language sql volatile security invoker set search_path='' as $$
 select exists (
   select from private.attendance_v2_ordinary_approval_cases c
   join private.attendance_v2_ordinary_approval_confirmations f using(case_id)
   join private.attendance_v2_privilege_bindings b on b.version=c.binding_version
   where g.operation in ('payroll-allocation-submit-own','payroll-allocation-view-own',
      'payroll-allocation-confirm','payroll-allocation-read')
    and g.active and g.kind='grant' and g.replaces_version is null
    and private.attendance_v2_privilege_use_kind(g.operation,g.relation)
    and c.case_id=g.decision_id and c.action='issue' and c.protected_intake_required
    and (g.organization_id,g.employer_id,g.binding_version,g.operation,g.mode_version,g.basis_version,
         g.holder_actor_id,g.holder_staff_id,g.holder_person_id,g.subject_person_id,
         g.scope_from,g.scope_until,g.valid_from,g.valid_until)
      =(c.organization_id,c.employer_id,c.binding_version,c.operation,c.mode_version,c.issuer_version,
         c.target_actor_id,c.target_staff_id,(c.target_pin->>'personId')::uuid,c.worker_person_id,
         c.scope_from,c.scope_until,c.valid_from,c.valid_until)
    and f.actor_id=c.reviewer_actor_id and c.recorded_at<=f.confirmed_at
    and f.confirmed_at<=p_at and p_at<c.expires_at
    and (c.reviewer_pin->'identity'->>'personId')::uuid not in (g.issued_by_person_id,g.holder_person_id,g.subject_person_id)
    and g.issued_by_person_id<>g.subject_person_id
    and b.binding_kind='worker' and b.payroll_version is null
    and (b.organization_id,b.employer_id,b.office_id,b.staff_id)=(c.organization_id,c.employer_id,c.office_id,c.worker_id)
    and private.attendance_v2_q11_binding_for_purpose(b.version,g.operation,p_at)
    and private.attendance_v2_ordinary_custody_current(c,p_at)
 )
$$;
revoke all on function private.attendance_v2_allocation_grant_scope(private.attendance_v2_privilege_events,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_privilege_transition()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  d private.attendance_v2_privilege_decisions%rowtype;
  b private.attendance_v2_privilege_bindings%rowtype;
  old_event private.attendance_v2_privilege_events%rowtype;
  issuer private.attendance_v2_privilege_events%rowtype;
  responsible private.attendance_v2_privilege_events%rowtype;
  ratified private.attendance_v2_privilege_events%rowtype;
  original_delegation private.attendance_v2_privilege_events%rowtype;
  v_mode text;
  v_mode_version bigint;
  v_marker bigint;
  v_active_responsible bigint;
  v_now timestamptz;
  v_today date;
  v_finish timestamptz;
  v_end boolean;
  v_setup_initial boolean;
begin
  -- Separate volatile SQL statements after lock acquisition get a current
  -- READ COMMITTED snapshot; a pre-existing REPEATABLE READ snapshot is not fresh.
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' then
    raise exception using errcode='25001',message='attendance privilege transition unavailable';
  end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=new.employer_id for no key update;
  if not found then raise exception using errcode='23514',message='attendance privilege transition unavailable'; end if;
  select c.mode,c.state_version into v_mode,v_mode_version from private.attendance_v2_office_controls c
    where c.organization_id=new.organization_id for share;
  if not private.attendance_v2_privilege_lock_session() then
    raise exception using errcode='23514',message='attendance privilege transition unavailable';
  end if;
  v_now := pg_catalog.clock_timestamp();
  v_today := (v_now at time zone 'Asia/Tokyo')::date;
  select * into d from private.attendance_v2_privilege_decisions e where e.decision_id=new.decision_id;
  if not found then raise exception using errcode='23514',message='attendance privilege transition unavailable'; end if;
  v_end := d.action in ('end-responsible','revoke-delegation','revoke-grant','revoke-exception');
  v_setup_initial := v_mode='setup-only' and new.kind='responsible' and new.active
    and new.replaces_version is null and private.attendance_v2_matches_initial_responsible_setup(
      new.organization_id,new.employer_id,new.decision_id,new.binding_version,new.mode_version);
  -- Preserve the existing stop/revoke rule outside setup. The setup mode
  -- accepts only the already confirmed first responsibility appointment.
  if v_mode_version is null or new.mode_version is distinct from v_mode_version
    or (v_mode='setup-only' and v_setup_initial is distinct from true)
    or (not v_end and v_mode<>'formal' and v_setup_initial is distinct from true)
    or auth.uid() is distinct from d.actor_id or not private.attendance_v2_privilege_session_at(v_now)
    or (d.organization_id,d.employer_id,d.target_record_id,d.target_actor_id,d.target_person_id,d.target_staff_id,
      d.target_account_version,d.target_authority_version,d.target_incident_version,d.subject_person_id,d.operation,d.relation,d.binding_version,d.actor_person_id)
      is distinct from (new.organization_id,new.employer_id,new.record_id,new.holder_actor_id,new.holder_person_id,new.holder_staff_id,
      new.holder_account_version,new.holder_authority_version,new.holder_incident_version,new.subject_person_id,new.operation,new.relation,new.binding_version,new.issued_by_person_id)
    or d.authorization_date is distinct from v_today or d.recorded_at>=v_now or v_now<d.available_at or v_now>=d.expires_at or d.actor_person_id=new.holder_person_id
    or not private.attendance_v2_privilege_actor_is_current(d.employer_id,d.actor_staff_id,d.actor_id,d.actor_person_id,d.actor_account_version,d.actor_authority_version,d.actor_incident_version,v_now)
    or (not v_end and not private.attendance_v2_privilege_actor_is_current(new.employer_id,new.holder_staff_id,new.holder_actor_id,
      new.holder_person_id,new.holder_account_version,new.holder_authority_version,new.holder_incident_version,v_now)) then
    raise exception using errcode='23514',message='attendance privilege transition unavailable';
  end if;
  select * into b from private.attendance_v2_privilege_bindings q where q.version=new.binding_version;
  if not found or (b.organization_id,b.employer_id) is distinct from (new.organization_id,new.employer_id)
    or (not v_end and (not private.attendance_v2_privilege_binding_is_current(new.binding_version,v_now)
      or new.scope_from<b.valid_from or new.scope_until>b.valid_until or new.valid_from<v_today
      or new.valid_from<b.valid_from or new.valid_until>b.valid_until))
    or (not v_end and new.kind<>'responsible' and (
      (new.relation='office' and b.binding_kind<>'office-settings')
      or (new.operation like 'payroll-%' and case
        when new.operation like 'payroll-allocation-%' then
          private.attendance_v2_allocation_grant_scope(new::private.attendance_v2_privilege_events,v_now) is not true
        else b.payroll_version is null end)
      or (new.relation in ('own','other') and (b.binding_kind<>'worker' or not exists(
        select 1 from private.attendance_v2_identity_staff s
        where s.employer_id=b.employer_id and s.staff_id=b.staff_id and s.person_id=new.subject_person_id
      )))
    )) or new.active = v_end then
    raise exception using errcode='23514',message='attendance privilege transition unavailable';
  end if;
  if new.replaces_version is not null then
    select * into old_event from private.attendance_v2_privilege_events o where o.version=new.replaces_version
      and o.organization_id=new.organization_id and o.employer_id=new.employer_id and o.record_id=new.record_id
      and o.kind=new.kind and o.active and not exists(
        select 1 from private.attendance_v2_privilege_events n where n.replaces_version=o.version);
    if not found then raise exception using errcode='23514',message='attendance privilege transition unavailable'; end if;
  end if;
  if v_end then
    if new.replaces_version is null or new.kind is distinct from (case d.action when 'end-responsible' then 'responsible'
      when 'revoke-delegation' then 'delegation' when 'revoke-grant' then 'grant' when 'revoke-exception' then 'exception' end)
      or not private.attendance_v2_privilege_same_authority(old_event,new)
      or (new.basis_version,new.ratifies_grant_version,new.valid_from,new.valid_until)
        is distinct from (old_event.basis_version,old_event.ratifies_grant_version,old_event.valid_from,old_event.valid_until) then
      raise exception using errcode='23514',message='attendance privilege transition unavailable';
    end if;
  elsif new.kind='responsible' then
    select pg_catalog.max(e.version), pg_catalog.count(*) filter (where e.active
      and v_today>=e.valid_from and v_today<e.valid_until and not exists(
        select 1 from private.attendance_v2_privilege_events n where n.replaces_version=e.version)
      and private.attendance_v2_privilege_actor_is_current(e.employer_id,e.holder_staff_id,e.holder_actor_id,
        e.holder_person_id,e.holder_account_version,e.holder_authority_version,e.holder_incident_version,v_now))
    into v_marker,v_active_responsible from private.attendance_v2_privilege_events e
    where e.organization_id=new.organization_id and e.employer_id=new.employer_id and e.kind='responsible';
    if new.valid_from<>v_today or d.expected_inventory_version is distinct from v_marker
      or (d.action='initial' and (v_marker is not null or new.replaces_version is not null))
      or (d.action='recover' and (v_marker is null or v_active_responsible<>0 or new.replaces_version is not null))
      or (d.action='replace' and (v_active_responsible<>1 or old_event.version is null or old_event.holder_person_id=new.holder_person_id
        or old_event.holder_person_id is distinct from d.actor_person_id
        or (private.attendance_v2_privilege_current_event(old_event.version,v_now)).version is null))
      or d.action not in ('initial','recover','replace') then
      raise exception using errcode='23514',message='attendance privilege transition unavailable';
    end if;
  else
    if new.replaces_version is not null or not private.attendance_v2_privilege_use_kind(new.operation,new.relation)
      or new.kind is distinct from (case d.action when 'delegate' then 'delegation' when 'issue' then 'grant'
        when 'ratify' then 'ratification' when 'exception' then 'exception' end) then
      raise exception using errcode='23514',message='attendance privilege transition unavailable';
    end if;
    issuer := private.attendance_v2_privilege_current_event(new.basis_version,v_now);
    if issuer.version is null or (issuer.organization_id,issuer.employer_id,issuer.holder_actor_id,issuer.holder_person_id,
      issuer.holder_staff_id,issuer.holder_account_version,issuer.holder_authority_version,issuer.holder_incident_version)
      is distinct from (new.organization_id,new.employer_id,d.actor_id,d.actor_person_id,d.actor_staff_id,
        d.actor_account_version,d.actor_authority_version,d.actor_incident_version)
      or not private.attendance_v2_privilege_actor_is_current(issuer.employer_id,issuer.holder_staff_id,issuer.holder_actor_id,
        issuer.holder_person_id,issuer.holder_account_version,issuer.holder_authority_version,issuer.holder_incident_version,v_now)
      or new.valid_from<issuer.valid_from or new.valid_until>issuer.valid_until
      or issuer.holder_person_id=new.holder_person_id then
      raise exception using errcode='23514',message='attendance privilege transition unavailable';
    end if;
    if issuer.kind='delegation' and new.kind='grant' then
      responsible := private.attendance_v2_privilege_current_event(issuer.basis_version,v_now);
      if responsible.version is null or responsible.kind<>'responsible' or responsible.holder_person_id=new.holder_person_id
        or (responsible.organization_id,responsible.employer_id) is distinct from (new.organization_id,new.employer_id)
        or (issuer.binding_version,issuer.operation,issuer.relation,issuer.subject_person_id)
          is distinct from (new.binding_version,new.operation,new.relation,new.subject_person_id)
        or new.scope_from<issuer.scope_from or new.scope_until>issuer.scope_until
        or not private.attendance_v2_privilege_actor_is_current(responsible.employer_id,responsible.holder_staff_id,
            responsible.holder_actor_id,responsible.holder_person_id,responsible.holder_account_version,responsible.holder_authority_version,responsible.holder_incident_version,v_now)
      then raise exception using errcode='23514',message='attendance privilege transition unavailable'; end if;
    elsif issuer.kind<>'responsible' then
      raise exception using errcode='23514',message='attendance privilege transition unavailable';
    end if;
    if (new.kind<>'delegation' and new.relation='own' and new.holder_person_id is distinct from new.subject_person_id)
      or (new.kind<>'delegation' and new.relation='other' and new.holder_person_id=new.subject_person_id)
      or (new.kind='exception' and (new.relation<>'own'
        or new.operation not in ('attendance-approve','attendance-finalize','payroll-finalize'))) then
      raise exception using errcode='23514',message='attendance privilege transition unavailable';
    end if;
    if new.kind='ratification' then
      ratified := private.attendance_v2_privilege_current_event(new.ratifies_grant_version,v_now);
      select * into original_delegation from private.attendance_v2_privilege_events t where t.version=ratified.basis_version;
      if ratified.version is null or ratified.kind<>'grant' or original_delegation.kind is distinct from 'delegation'
        or original_delegation.holder_person_id=d.actor_person_id
        or not private.attendance_v2_privilege_same_authority(ratified,new)
      then raise exception using errcode='23514',message='attendance privilege transition unavailable'; end if;
    end if;
  end if;
  v_finish := pg_catalog.clock_timestamp();
  if (v_finish at time zone 'Asia/Tokyo')::date<>v_today or v_finish>=d.expires_at
    or not private.attendance_v2_privilege_session_at(v_finish)
    or not private.attendance_v2_privilege_actor_is_current(d.employer_id,d.actor_staff_id,d.actor_id,
      d.actor_person_id,d.actor_account_version,d.actor_authority_version,d.actor_incident_version,v_finish)
    or (not v_end and (
      not private.attendance_v2_privilege_binding_is_current(new.binding_version,v_finish)
      or not private.attendance_v2_privilege_actor_is_current(new.employer_id,new.holder_staff_id,new.holder_actor_id,
        new.holder_person_id,new.holder_account_version,new.holder_authority_version,new.holder_incident_version,v_finish)
      or (responsible.version is not null and not private.attendance_v2_privilege_actor_is_current(responsible.employer_id,
        responsible.holder_staff_id,responsible.holder_actor_id,responsible.holder_person_id,responsible.holder_account_version,
        responsible.holder_authority_version,responsible.holder_incident_version,v_finish))
    )) then
    raise exception using errcode='23514',message='attendance privilege transition unavailable';
  end if;
  new.version := pg_catalog.nextval('private.attendance_v2_privilege_version');
  new.recorded_at := v_now;
  return new;
end
$$;
revoke all on function private.attendance_v2_privilege_transition()
  from public,anon,authenticated,service_role,mcp_import;
