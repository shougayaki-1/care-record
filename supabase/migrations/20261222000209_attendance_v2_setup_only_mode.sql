-- #285: a private, versioned initial-setup mode. Depends on 205–208.
-- The default OFF, database-assigned state_version, ACL and RLS are unchanged.
-- No organization, review, publisher or approval is installed by this change.
alter table private.attendance_v2_office_controls
  drop constraint attendance_v2_office_controls_mode_check;
alter table private.attendance_v2_office_controls
  add constraint attendance_v2_office_controls_mode_check
  check (mode in ('off','setup-only','comparison','formal','normal-stop','emergency-stop'));

-- Only the new mode participates in this check; every legacy mode pair keeps
-- its previous behavior. Leaving setup for emergency stop must remain possible.
-- Neither entering nor ending setup creates a formal/candidate approval.
create function private.attendance_v2_setup_mode_transition()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op='INSERT' then
    if new.mode='setup-only' then
      raise check_violation using message='attendance setup transition unavailable';
    end if;
  elsif (new.mode='setup-only' and old.mode not in ('off','setup-only'))
    or (old.mode='setup-only' and new.mode not in ('setup-only','off','emergency-stop')) then
    raise check_violation using message='attendance setup transition unavailable';
  end if;
  return new;
end
$$;
create trigger attendance_v2_setup_mode_transition
  before insert or update of mode on private.attendance_v2_office_controls
  for each row execute function private.attendance_v2_setup_mode_transition();
revoke all on function private.attendance_v2_setup_mode_transition()
  from public,anon,authenticated,service_role,mcp_import;

-- Predicate only. A setup reader/writer first locks the exact office control
-- and proves its current authenticated actor, scope, independent approval and
-- decision. A true mode/epoch result is not a substitute for those checks.
create function private.attendance_v2_setup_mode_allows(p_org uuid,p_expected_mode_version bigint,p_operation text)
returns boolean language sql stable security invoker set search_path = '' as $$
  select coalesce(p_operation in ('register-initial-identity','register-office-binding','designate-initial-responsible'),false)
    and exists(select 1 from private.attendance_v2_office_controls c
      where c.organization_id=p_org and c.mode='setup-only' and c.state_version=p_expected_mode_version);
$$;
revoke all on function private.attendance_v2_setup_mode_allows(uuid,bigint,text)
  from public,anon,authenticated,service_role,mcp_import;

-- The 207/208 placeholders are NULL until their own source migrations and the
-- current independently controlled setup mode exist. No upgrade of 205 from
-- its formal-only contract. Callers must acquire the usual domain locks.
create or replace function private.attendance_v2_identity_onboarding_window_version(p_org uuid)
returns bigint language sql stable security invoker set search_path = '' as $$
  select c.state_version from private.attendance_v2_office_controls c
    where c.organization_id=p_org
      and private.attendance_v2_setup_mode_allows(p_org,c.state_version,'register-initial-identity');
$$;
create or replace function private.attendance_v2_privilege_initial_setup_window_version(p_org uuid)
returns bigint language sql stable security invoker set search_path = '' as $$
  select c.state_version from private.attendance_v2_office_controls c
    where c.organization_id=p_org
      and private.attendance_v2_setup_mode_allows(p_org,c.state_version,'register-office-binding');
$$;
revoke all on function private.attendance_v2_identity_onboarding_window_version(uuid),
  private.attendance_v2_privilege_initial_setup_window_version(uuid)
  from public,anon,authenticated,service_role,mcp_import;

-- Only a sealed 208 registration can reach the 206 legal-human confirmation
-- in setup. The existing 208 veto still checks both attestation generations,
-- separate people, active session, tenant membership, and deadlines at append.
-- No permission grant, delegation, existing-role recovery or direct issuance.
create function private.attendance_v2_matches_initial_responsible_setup(
  p_org uuid,p_employer uuid,p_decision uuid,p_binding_version bigint,p_mode_version bigint
)
returns boolean language sql stable security invoker set search_path='' as $$
  select private.attendance_v2_setup_mode_allows(p_org,p_mode_version,'designate-initial-responsible')
    and exists(select 1 from private.attendance_v2_privilege_bootstrap_registrations r
      join private.attendance_v2_privilege_bootstrap_cases c on c.case_id=r.case_id
      join private.attendance_v2_privilege_bootstrap_confirmations f on f.case_id=r.case_id
      join private.attendance_v2_privilege_decisions d on d.decision_id=r.decision_id
      join private.attendance_v2_privilege_bindings b on b.version=r.binding_version
      where (r.decision_id,r.binding_version,c.organization_id,c.employer_id,c.mode_version)
              =(p_decision,p_binding_version,p_org,p_employer,p_mode_version)
        and c.lane='setup-only' and c.action='initial' and d.action='initial' and c.inventory_version is null and d.expected_inventory_version is null
        and (c.binding_version is null or c.binding_version=r.binding_version)
        and r.registrar_actor_id=c.registrar_actor_id
        and (d.organization_id,d.employer_id,d.binding_version,d.actor_id,d.actor_person_id,d.target_actor_id,d.target_person_id)
          =(p_org,p_employer,p_binding_version,c.legal_actor_id,c.legal_person_id,c.target_actor_id,c.target_person_id)
        and d.subject_person_id is null and d.operation is null and d.relation is null
        and (b.organization_id,b.employer_id,b.office_id)=(p_org,p_employer,c.office_id)
        and b.binding_kind='office-settings'
        and not exists(select 1 from private.attendance_v2_privilege_events e
            where (e.organization_id,e.employer_id,e.kind)=(p_org,p_employer,'responsible')));
$$;
revoke all on function private.attendance_v2_matches_initial_responsible_setup(uuid,uuid,uuid,bigint,bigint)
  from public,anon,authenticated,service_role,mcp_import;

-- Replace only the mode branch of the 535 append guard and 206 review guard.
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
      or (new.operation like 'payroll-%' and b.payroll_version is null)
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

create function private.attendance_v2_privilege_office_review_state(p_org_id uuid,p_decision_id uuid,p_setup_only boolean)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  d private.attendance_v2_privilege_decisions%rowtype;
  r private.attendance_v2_privilege_office_reviews%rowtype;
  v_actor uuid := auth.uid();
  v_now timestamptz;
  v_mode text;
  v_version bigint;
  v_is_revoke boolean;
  v_setup_initial boolean;
  issuer private.attendance_v2_privilege_events%rowtype;
  v_denied constant jsonb := '{"status":"denied"}'::jsonb;
  v_held constant jsonb := '{"status":"held"}'::jsonb;
begin
  if v_actor is null or p_org_id is null or p_decision_id is null
    or auth.role() is distinct from 'authenticated' or (auth.jwt()->>'client_id') is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return v_denied; end if;
  -- Classify the requested route before touching any decision or labels.
  if coalesce((select c.mode='setup-only' from private.attendance_v2_office_controls c
      where c.organization_id=p_org_id),false) is distinct from p_setup_only then return v_denied; end if;
  select * into d from private.attendance_v2_privilege_decisions x
    where x.decision_id=p_decision_id and x.organization_id=p_org_id and x.actor_id=v_actor;
  if not found then return v_denied; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=d.employer_id for no key update;
  if not found then return v_denied; end if;
  select c.mode,c.state_version into v_mode,v_version
    from private.attendance_v2_office_controls c where c.organization_id=p_org_id for share;
  if not private.attendance_v2_privilege_lock_session() then return v_denied; end if;
  perform 1 from public.organization_members m where m.organization_id=p_org_id and m.user_id=v_actor for share;
  if not found then return v_denied; end if;
  v_now := pg_catalog.clock_timestamp();
  if public.is_org_member(p_org_id) is distinct from true
    or not private.attendance_v2_privilege_session_at(v_now)
    or not private.attendance_v2_privilege_actor_is_current(d.employer_id,d.actor_staff_id,d.actor_id,
      d.actor_person_id,d.actor_account_version,d.actor_authority_version,d.actor_incident_version,v_now)
  then return v_denied; end if;
  select * into r from private.attendance_v2_privilege_office_reviews x where x.decision_id=d.decision_id;
  -- No distinction between an unknown review and a different human's review.
  if not found or coalesce(v_mode='setup-only',false) is distinct from p_setup_only then return v_denied; end if;
  v_is_revoke := d.action in ('end-responsible','revoke-delegation','revoke-grant');
  v_setup_initial := v_mode='setup-only' and r.replaces_version is null
    and private.attendance_v2_matches_initial_responsible_setup(
      d.organization_id,d.employer_id,d.decision_id,d.binding_version,r.mode_version);
  if v_version is distinct from r.mode_version
    or (v_mode='setup-only' and v_setup_initial is distinct from true)
    or (not v_is_revoke and v_mode is distinct from 'formal' and v_setup_initial is distinct from true)
    or v_now>=r.expires_at or v_now<d.available_at or v_now>=d.expires_at or d.recorded_at>=v_now
    or d.authorization_date is distinct from (v_now at time zone 'Asia/Tokyo')::date
    or exists(select 1 from private.attendance_v2_privilege_events e where e.decision_id=d.decision_id)
    or (not v_is_revoke and (not private.attendance_v2_privilege_binding_is_current(d.binding_version,v_now)
      or not private.attendance_v2_privilege_actor_is_current(d.employer_id,d.target_staff_id,d.target_actor_id,
        d.target_person_id,d.target_account_version,d.target_authority_version,d.target_incident_version,v_now)))
  then return v_held; end if;
  if not v_is_revoke and r.basis_version is not null then
    issuer := private.attendance_v2_privilege_current_event(r.basis_version,v_now);
    if issuer.version is null or issuer.kind not in ('responsible','delegation')
      or (issuer.organization_id,issuer.employer_id,issuer.binding_version,issuer.holder_actor_id,issuer.holder_person_id)
           is distinct from (d.organization_id,d.employer_id,d.binding_version,d.actor_id,d.actor_person_id)
      or not private.attendance_v2_privilege_actor_is_current(issuer.employer_id,issuer.holder_staff_id,
        issuer.holder_actor_id,issuer.holder_person_id,issuer.holder_account_version,issuer.holder_authority_version,
        issuer.holder_incident_version,v_now) then return v_held; end if;
  end if;
  if not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then return v_denied; end if;
  return pg_catalog.jsonb_build_object('status','ready','review',pg_catalog.jsonb_build_object(
    'decisionId',d.decision_id,'reviewId',r.review_id,'action',d.action,'permission',d.operation,
    'employerLabel',r.employer_label,'officeLabel',r.office_label,'recipientLabel',r.recipient_label,
    'scopeFrom',r.scope_from,'scopeUntil',r.scope_until,'validFrom',r.valid_from,'validUntil',r.valid_until,
    'reviewExpiresAt',r.expires_at,'canReauthenticateWithPassword',coalesce(public.current_user_has_password(),false)));
end
$$;

-- Keep the old 206 review endpoint formal-only (plus its existing stop/revoke
-- behavior). Setup can neither be listed there nor applied using the old RPC.
create or replace function private.attendance_v2_privilege_office_review_state(p_org_id uuid,p_decision_id uuid)
returns jsonb language sql volatile security invoker set search_path = '' as $$
  select private.attendance_v2_privilege_office_review_state(p_org_id,p_decision_id,false);
$$;

create function private.attendance_v2_apply_privilege_office_decision(
  p_org_id uuid,p_decision_id uuid,p_review_id uuid,p_reauth_token text,p_setup_only boolean
)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  d private.attendance_v2_privilege_decisions%rowtype;
  r private.attendance_v2_privilege_office_reviews%rowtype;
  v_state jsonb;
  v_kind text;
  v_is_revoke boolean;
  v_finish timestamptz;
  v_held constant jsonb := '{"status":"held"}'::jsonb;
begin
  v_state := private.attendance_v2_privilege_office_review_state(p_org_id,p_decision_id,p_setup_only);
  if v_state->>'status'='denied' then return '{"status":"denied"}'::jsonb; end if;
  if v_state->>'status' is distinct from 'ready'
    or (v_state->'review'->>'reviewId')::uuid is distinct from p_review_id
    or (v_state->'review'->>'canReauthenticateWithPassword')::boolean is distinct from true then return v_held; end if;

  select * into strict d from private.attendance_v2_privilege_decisions where decision_id=p_decision_id;
  select * into strict r from private.attendance_v2_privilege_office_reviews where review_id=p_review_id and decision_id=p_decision_id;
  v_kind := case d.action
    when 'initial' then 'responsible' when 'replace' then 'responsible' when 'recover' then 'responsible' when 'end-responsible' then 'responsible'
    when 'delegate' then 'delegation' when 'revoke-delegation' then 'delegation'
    when 'issue' then 'grant' when 'revoke-grant' then 'grant'
  end;
  v_is_revoke := d.action in ('end-responsible','revoke-delegation','revoke-grant');

  -- When the internal transition or audit fails, roll back both the one-use
  -- proof and append. Never auto-retry, report raw errors or rewrite history.
  begin
    if not private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_org_id,p_decision_id,null,p_review_id,p_reauth_token) then
      return v_held;
    end if;
    insert into private.attendance_v2_privilege_events(record_id,organization_id,employer_id,kind,active,decision_id,
      holder_actor_id,holder_person_id,holder_staff_id,holder_account_version,holder_authority_version,holder_incident_version,
      subject_person_id,operation,relation,binding_version,scope_from,scope_until,valid_from,valid_until,issued_by_person_id,
      basis_version,ratifies_grant_version,replaces_version,mode_version)
    values(d.target_record_id,d.organization_id,d.employer_id,v_kind,not v_is_revoke,d.decision_id,
      d.target_actor_id,d.target_person_id,d.target_staff_id,d.target_account_version,d.target_authority_version,d.target_incident_version,
      d.subject_person_id,d.operation,d.relation,d.binding_version,r.scope_from,r.scope_until,r.valid_from,r.valid_until,d.actor_person_id,
      r.basis_version,null,r.replaces_version,r.mode_version);
    v_finish := pg_catalog.clock_timestamp();
    if v_finish >= r.expires_at or v_finish >= d.expires_at
      or not private.attendance_v2_privilege_session_at(v_finish) then
      raise exception using errcode='23514',message='attendance privilege review unavailable';
    end if;
  exception when integrity_constraint_violation or invalid_transaction_state or serialization_failure or deadlock_detected then
    return v_held;
  end;
  return pg_catalog.jsonb_build_object('status','applied','reviewId',r.review_id);
end
$$;

create or replace function public.apply_attendance_v2_privilege_office_decision(
  p_org_id uuid,p_decision_id uuid,p_review_id uuid,p_reauth_token text
) returns jsonb language sql volatile security definer set search_path = '' as $$
  select private.attendance_v2_apply_privilege_office_decision(p_org_id,p_decision_id,p_review_id,p_reauth_token,false);
$$;

create function public.review_attendance_v2_setup_initial_responsible(p_org_id uuid,p_decision_id uuid)
returns jsonb language sql volatile security definer set search_path = '' as $$
  select private.attendance_v2_privilege_office_review_state(p_org_id,p_decision_id,true);
$$;

create function public.apply_attendance_v2_setup_initial_responsible(
  p_org_id uuid,p_decision_id uuid,p_review_id uuid,p_reauth_token text
) returns jsonb language sql volatile security definer set search_path = '' as $$
  select private.attendance_v2_apply_privilege_office_decision(p_org_id,p_decision_id,p_review_id,p_reauth_token,true);
$$;
revoke all on function private.attendance_v2_privilege_office_review_state(uuid,uuid,boolean),
  private.attendance_v2_apply_privilege_office_decision(uuid,uuid,uuid,text,boolean),
  public.review_attendance_v2_setup_initial_responsible(uuid,uuid),
  public.apply_attendance_v2_setup_initial_responsible(uuid,uuid,uuid,text)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.review_attendance_v2_setup_initial_responsible(uuid,uuid),
  public.apply_attendance_v2_setup_initial_responsible(uuid,uuid,uuid,text) to authenticated;

-- Only the setup-window scope and its separately bound password proof are
-- additive. Existing reauth purposes and provider/SSO proofs are unchanged.
alter table public.reauth_grants drop constraint reauth_grants_purpose_check;
alter table public.reauth_grants add constraint reauth_grants_purpose_check check (purpose in (
  'owner_transfer', 'owner_add', 'organization_delete', 'external_secret_change', 'backup_restore',
  'account_password_change', 'account_email_change', 'account_delete', 'account_password_reset', 'mcp_connection',
  'attendance_v2_identity_setup_decision', 'attendance_v2_privilege_decision',
  'attendance_v2_identity_onboarding_review', 'attendance_v2_identity_onboarding_register',
  'attendance_v2_privilege_bootstrap_review', 'attendance_v2_privilege_bootstrap_register','attendance_v2_setup_mode_decision'
));
alter table public.reauth_grants drop constraint reauth_grants_attendance_v2_scope_check;
alter table public.reauth_grants add constraint reauth_grants_attendance_v2_scope_check check (
  case
    when purpose = 'attendance_v2_identity_setup_decision' then
      attendance_v2_organization_id is not null and attendance_v2_decision_id is not null
      and attendance_v2_mode_version is not null
      and attendance_v2_mode_version between 1 and 9007199254740991
      and attendance_v2_review_id is null
    when purpose in ('attendance_v2_privilege_decision','attendance_v2_identity_onboarding_review',
      'attendance_v2_identity_onboarding_register','attendance_v2_privilege_bootstrap_review','attendance_v2_privilege_bootstrap_register','attendance_v2_setup_mode_decision') then
      attendance_v2_organization_id is not null and attendance_v2_decision_id is not null
      and attendance_v2_mode_version is null and attendance_v2_review_id is not null
    else attendance_v2_organization_id is null and attendance_v2_decision_id is null
      and attendance_v2_mode_version is null and attendance_v2_review_id is null
  end
);
-- Do not widen provider/SSO challenges; they do not carry this scope.
create or replace function private.consume_attendance_v2_bound_reauth(
  p_purpose text, p_organization_id uuid, p_decision_id uuid,
  p_mode_version bigint, p_review_id uuid, p_token text
)
returns boolean language plpgsql volatile security invoker set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_session text := auth.jwt()->>'session_id';
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_used uuid;
begin
  if v_actor is null or v_session is null or p_organization_id is null or p_decision_id is null
    or auth.role() is distinct from 'authenticated' or (auth.jwt()->>'client_id') is not null
    or not private.attendance_v2_privilege_session_at(v_now)
    or p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$'
    or not coalesce(case
      when p_purpose = 'attendance_v2_identity_setup_decision' then
        p_mode_version between 1 and 9007199254740991 and p_review_id is null
      when p_purpose in ('attendance_v2_privilege_decision','attendance_v2_identity_onboarding_review',
        'attendance_v2_identity_onboarding_register','attendance_v2_privilege_bootstrap_review','attendance_v2_privilege_bootstrap_register','attendance_v2_setup_mode_decision')
      then p_mode_version is null and p_review_id is not null
      else false
    end, false) then return false; end if;

  -- Caller holds its own domain and session locks. This UPDATE both locks and
  -- consumes the single matching proof, within the caller's write transaction.
  update public.reauth_grants g set used_at = pg_catalog.clock_timestamp()
    where g.user_id = v_actor and g.auth_session_id = v_session and g.purpose = p_purpose
      and g.attendance_v2_organization_id = p_organization_id and g.attendance_v2_decision_id = p_decision_id
      and g.attendance_v2_mode_version is not distinct from p_mode_version
      and g.attendance_v2_review_id is not distinct from p_review_id
      and g.token_hash = pg_catalog.encode(extensions.digest(p_token,'sha256'),'hex')
      and g.used_at is null and g.expires_at > pg_catalog.clock_timestamp()
    returning g.user_id into v_used;
  return v_used is not null;
end
$$;
revoke all on function private.consume_attendance_v2_bound_reauth(text,uuid,uuid,bigint,uuid,text)
  from public, anon, authenticated, service_role, mcp_import;

alter table private.attendance_v2_onboarding_operator_attestations
  drop constraint attendance_v2_onboarding_operator_attestations_scope_check;
alter table private.attendance_v2_onboarding_operator_attestations
  add constraint attendance_v2_onboarding_operator_attestations_scope_check
  check (scope in ('identity-initial','privilege-initial','privilege-recovery','setup-window'));

create or replace function private.provision_attendance_v2_onboarding_operator(
  p_org uuid,p_actor uuid,p_operator_identity uuid,p_scope text,p_purpose text,
  p_authority_basis uuid,p_reviewed_by_identity uuid,p_expires_at timestamptz,p_expected_prior bigint
)
returns bigint language plpgsql security invoker set search_path='' as $$
declare current_marker jsonb; v_now timestamptz; v_version bigint; v_id uuid;
begin
  if p_org is null or p_actor is null or p_operator_identity is null or p_authority_basis is null or
    p_reviewed_by_identity is null or p_reviewed_by_identity=p_operator_identity or p_scope is null or p_purpose is null or
    p_scope not in ('identity-initial','privilege-initial','privilege-recovery','setup-window') or p_purpose not in ('register','review')
  then return null; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_operator_identity::text,20701));
  perform 1 from public.organizations o where o.id=p_org and o.deleted_at is null for share;
  if not found then return null; end if;
  select u.raw_app_meta_data->'attendance_v2_onboarding' into current_marker
    from auth.users u where u.id=p_actor and u.deleted_at is null for update;
  if not found then return null; end if;
  v_now:=pg_catalog.clock_timestamp();
  if p_expires_at is null or not pg_catalog.isfinite(p_expires_at) or p_expires_at<=v_now
    or p_expires_at>v_now+interval '24 hours'
    or (current_marker is null and p_expected_prior is not null)
    or (current_marker is not null and (p_expected_prior is null or current_marker->>'version' is distinct from p_expected_prior::text))
    or exists(select 1 from auth.users u where u.id=p_actor and u.banned_until>v_now)
    or exists(select 1 from private.attendance_v2_onboarding_operator_attestations t
      where (t.actor_id=p_actor and t.operator_identity_id<>p_operator_identity)
        or (t.operator_identity_id=p_operator_identity and t.actor_id<>p_actor))
  then return null; end if;
  v_version:=pg_catalog.nextval('private.attendance_v2_identity_version'::regclass);
  v_id:=pg_catalog.gen_random_uuid();
  insert into private.attendance_v2_onboarding_operator_attestations(version,attestation_id,organization_id,actor_id,
    operator_identity_id,scope,purpose,authority_basis_id,reviewed_by_identity_id,provisioned_by_role,provisioned_at,expires_at)
    values(v_version,v_id,p_org,p_actor,p_operator_identity,p_scope,p_purpose,p_authority_basis,p_reviewed_by_identity,session_user,v_now,p_expires_at);
  update auth.users set raw_app_meta_data=pg_catalog.jsonb_set(coalesce(raw_app_meta_data,'{}'::jsonb),'{attendance_v2_onboarding}',
    pg_catalog.jsonb_build_object('version',v_version,'attestationId',v_id,'organizationId',p_org,'scope',p_scope,'purpose',p_purpose))
    where id=p_actor;
  return v_version;
end $$;

-- An unknown office mode already means OFF to readers. The protected
-- initializer can materialize only an OFF baseline once. Its two attested
-- platform operator identities are independent of business identity rows,
-- which 207 does not publish until the setup window is open.
create table private.attendance_v2_setup_off_initializations (
  organization_id uuid primary key,
  mode_version bigint not null unique check (mode_version between 1 and 9007199254740991),
  operator_attestation_id uuid not null references private.attendance_v2_onboarding_operator_attestations(attestation_id),
  reviewer_attestation_id uuid not null references private.attendance_v2_onboarding_operator_attestations(attestation_id),
  independent_basis_id uuid not null unique,
  recorded_by_role name not null,
  recorded_at timestamptz not null,
  check (operator_attestation_id<>reviewer_attestation_id)
);
alter table private.attendance_v2_setup_off_initializations enable row level security;
alter table private.attendance_v2_setup_off_initializations force row level security;
revoke all on table private.attendance_v2_setup_off_initializations from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_setup_off_initializations_immutable before update or delete or truncate
  on private.attendance_v2_setup_off_initializations for each statement execute function private.attendance_v2_privilege_immutable();

-- Maintenance-only registration of externally verified, independently
-- approved evidence. Never acts as the attending clinician or as a browser
-- operator in the audit: the real maintenance role is retained privately.
create function private.initialize_attendance_v2_setup_office_off(
  p_org_id uuid,p_operator uuid,p_reviewer uuid,p_independent_basis_id uuid
) returns bigint language plpgsql volatile security invoker set search_path='' as $$
declare
  v_now timestamptz;
  v_version bigint;
  v_operator jsonb;
  v_reviewer jsonb;
begin
  if p_org_id is null or p_operator is null or p_reviewer is null or p_operator=p_reviewer
    or p_independent_basis_id is null or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_independent_basis_id::text,20901));
  perform 1 from public.organizations o where o.id=p_org_id and o.deleted_at is null for no key update;
  if not found or exists(select 1 from private.attendance_v2_office_controls c where c.organization_id=p_org_id)
    or exists(select 1 from private.attendance_v2_setup_off_initializations h
      where h.organization_id=p_org_id or h.independent_basis_id=p_independent_basis_id)
    or exists(select 1 from private.attendance_v2_setup_mode_decisions d where d.independent_basis_id=p_independent_basis_id) then return null; end if;
  perform 1 from auth.users u where u.id in (p_operator,p_reviewer) order by u.id for share;
  v_now := pg_catalog.clock_timestamp();
  v_operator := private.read_attendance_v2_onboarding_operator_at(p_org_id,p_operator,'setup-window','register',v_now);
  v_reviewer := private.read_attendance_v2_onboarding_operator_at(p_org_id,p_reviewer,'setup-window','review',v_now);
  if v_operator is null or v_reviewer is null
    or v_operator->>'operatorIdentityId'=v_reviewer->>'operatorIdentityId' then return null; end if;
  begin
    insert into private.attendance_v2_office_controls(organization_id,mode) values(p_org_id,'off')
      on conflict (organization_id) do nothing returning state_version into v_version;
    if v_version is null then return null; end if;
    insert into private.attendance_v2_setup_off_initializations(organization_id,mode_version,operator_attestation_id,
      reviewer_attestation_id,independent_basis_id,recorded_by_role,recorded_at)
    values(p_org_id,v_version,(v_operator->>'attestationId')::uuid,(v_reviewer->>'attestationId')::uuid,
      p_independent_basis_id,session_user,v_now);
    insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome,details)
    values(p_org_id,'attendance_v2.setup-mode.initialize-off','attendance_v2_setup_mode',p_org_id::text,
      p_independent_basis_id::text,'success',pg_catalog.jsonb_build_object('modeVersion',v_version,'entrypoint','protected-maintenance'));
    v_now := pg_catalog.clock_timestamp();
    if v_operator is distinct from private.read_attendance_v2_onboarding_operator_at(p_org_id,p_operator,'setup-window','register',v_now)
      or v_reviewer is distinct from private.read_attendance_v2_onboarding_operator_at(p_org_id,p_reviewer,'setup-window','review',v_now) then
      raise check_violation using message='attendance setup baseline unavailable';
    end if;
  exception when integrity_constraint_violation or invalid_transaction_state or serialization_failure or deadlock_detected then
    return null;
  end;
  return v_version;
end
$$;
revoke all on function private.initialize_attendance_v2_setup_office_off(uuid,uuid,uuid,uuid)
  from public,anon,authenticated,service_role,mcp_import;

-- A separate externally verified human decision is required to enter or end
-- the setup window. Neither a setup decision nor its publisher is public.
create table private.attendance_v2_setup_mode_decisions (
  decision_id uuid primary key default pg_catalog.gen_random_uuid(),
  review_id uuid not null unique default pg_catalog.gen_random_uuid(),
  organization_id uuid not null,
  action text not null check (action in ('start','finish')),
  expected_mode_version bigint not null check (expected_mode_version between 1 and 9007199254740991),
  operator_actor_id uuid not null,
  operator_person_id uuid not null,
  operator_attestation_id uuid not null references private.attendance_v2_onboarding_operator_attestations(attestation_id),
  operator_version bigint not null check (operator_version between 1 and 9007199254740991),
  reviewer_actor_id uuid not null check (reviewer_actor_id<>operator_actor_id),
  reviewer_person_id uuid not null check (reviewer_person_id<>operator_person_id),
  reviewer_attestation_id uuid not null references private.attendance_v2_onboarding_operator_attestations(attestation_id),
  reviewer_version bigint not null check (reviewer_version between 1 and 9007199254740991),
  independent_basis_id uuid not null unique,
  recorded_at timestamptz not null,
  expires_at timestamptz not null check (expires_at>recorded_at and expires_at<=recorded_at+interval '15 minutes')
);
alter table private.attendance_v2_setup_mode_decisions enable row level security;
alter table private.attendance_v2_setup_mode_decisions force row level security;
revoke all on table private.attendance_v2_setup_mode_decisions from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_setup_mode_decisions_immutable before update or delete or truncate
  on private.attendance_v2_setup_mode_decisions for each statement execute function private.attendance_v2_privilege_immutable();

-- Protected control-plane issuer only. This never creates operator/reviewer
-- attestations nor treats the existence of an ID as the approval. An authorized
-- maintainer records the independently verified exact decision reference;
-- no runtime role can invoke this function or write the ledger.
create function private.record_attendance_v2_setup_mode_decision(
  p_org_id uuid,p_action text,p_expected_mode_version bigint,p_operator uuid,p_reviewer uuid,
  p_independent_basis_id uuid,p_expires_at timestamptz
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare
  v_mode text;
  v_version bigint;
  v_now timestamptz;
  v_operator jsonb;
  v_reviewer jsonb;
  v_decision uuid;
begin
  if p_org_id is null or p_operator is null or p_reviewer is null or p_operator=p_reviewer or p_independent_basis_id is null
    or p_action is null or p_action not in ('start','finish')
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_independent_basis_id::text,20901));
  if exists(select 1 from private.attendance_v2_setup_off_initializations i where i.independent_basis_id=p_independent_basis_id) then
    return null;
  end if;
  perform 1 from public.organizations o where o.id=p_org_id and o.deleted_at is null for share;
  if not found then return null; end if;
  select c.mode,c.state_version into v_mode,v_version
    from private.attendance_v2_office_controls c where c.organization_id=p_org_id for share;
  if v_version is null or v_version is distinct from p_expected_mode_version
    or v_mode is distinct from (case p_action when 'start' then 'off' else 'setup-only' end) then return null; end if;
  perform 1 from auth.users u where u.id in (p_operator,p_reviewer) order by u.id for share;
  v_now := pg_catalog.clock_timestamp();
  if p_expires_at is null or not pg_catalog.isfinite(p_expires_at) or p_expires_at<=v_now
    or p_expires_at>v_now+interval '15 minutes' then return null; end if;
  v_operator := private.read_attendance_v2_onboarding_operator_at(p_org_id,p_operator,'setup-window','register',v_now);
  v_reviewer := private.read_attendance_v2_onboarding_operator_at(p_org_id,p_reviewer,'setup-window','review',v_now);
  if v_operator is null or v_reviewer is null
    or v_operator->>'operatorIdentityId'=v_reviewer->>'operatorIdentityId' then return null; end if;
  insert into private.attendance_v2_setup_mode_decisions (organization_id,action,expected_mode_version,
    operator_actor_id,operator_person_id,operator_attestation_id,operator_version,
    reviewer_actor_id,reviewer_person_id,reviewer_attestation_id,reviewer_version,independent_basis_id,recorded_at,expires_at)
  values(p_org_id,p_action,v_version,p_operator,(v_operator->>'operatorIdentityId')::uuid,
    (v_operator->>'attestationId')::uuid,(v_operator->>'version')::bigint,p_reviewer,(v_reviewer->>'operatorIdentityId')::uuid,
    (v_reviewer->>'attestationId')::uuid,(v_reviewer->>'version')::bigint,p_independent_basis_id,v_now,p_expires_at)
  returning decision_id into v_decision;
  return v_decision;
end
$$;
revoke all on function private.record_attendance_v2_setup_mode_decision(uuid,text,bigint,uuid,uuid,uuid,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;

create function private.attendance_v2_setup_mode_attestations_current(
  d private.attendance_v2_setup_mode_decisions,p_at timestamptz
) returns boolean language sql stable security invoker set search_path='' as $$
  select d.operator_person_id<>d.reviewer_person_id
    and (private.read_attendance_v2_onboarding_operator_at(d.organization_id,d.operator_actor_id,'setup-window','register',p_at),
      private.read_attendance_v2_onboarding_operator_at(d.organization_id,d.reviewer_actor_id,'setup-window','review',p_at))
    is not distinct from (pg_catalog.jsonb_build_object('operatorIdentityId',d.operator_person_id,
      'attestationId',d.operator_attestation_id,'version',d.operator_version),
      pg_catalog.jsonb_build_object('operatorIdentityId',d.reviewer_person_id,'attestationId',d.reviewer_attestation_id,'version',d.reviewer_version));
$$;
revoke all on function private.attendance_v2_setup_mode_attestations_current(private.attendance_v2_setup_mode_decisions,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;

create function private.attendance_v2_setup_mode_decision_state(p_org_id uuid,p_decision_id uuid,p_apply boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  d private.attendance_v2_setup_mode_decisions%rowtype;
  v_mode text;
  v_version bigint;
  v_now timestamptz;
  v_name text;
  v_denied constant jsonb := '{"status":"denied"}'::jsonb;
  v_held constant jsonb := '{"status":"held"}'::jsonb;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or (auth.jwt()->>'client_id') is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return v_denied; end if;
  select * into d from private.attendance_v2_setup_mode_decisions x
    where (x.organization_id,x.decision_id,x.operator_actor_id)=(p_org_id,p_decision_id,auth.uid());
  if not found then return v_denied; end if;
  -- 207 can lock the organization before waiting on the office control.
  -- Match that order, then lock session and both Auth rows. No employer data is read.
  select pg_catalog.btrim(o.name) into v_name from public.organizations o where o.id=p_org_id and o.deleted_at is null for share;
  if not found then return v_denied; end if;
  if p_apply then
    select mode,state_version into v_mode,v_version
      from private.attendance_v2_office_controls where organization_id=p_org_id for update;
  else
    select mode,state_version into v_mode,v_version
      from private.attendance_v2_office_controls where organization_id=p_org_id for share;
  end if;
  if not private.attendance_v2_privilege_lock_session() then return v_denied; end if;
  perform 1 from auth.users u where u.id in (d.operator_actor_id,d.reviewer_actor_id) order by u.id for share;
  v_now := pg_catalog.clock_timestamp();
  if not private.attendance_v2_privilege_session_at(v_now)
    or not private.attendance_v2_setup_mode_attestations_current(d,v_now) then return v_denied; end if;
  if v_version is distinct from d.expected_mode_version or v_now>=d.expires_at or v_now<d.recorded_at
    or v_mode is distinct from (case d.action when 'start' then 'off' else 'setup-only' end) then return v_held; end if;
  return pg_catalog.jsonb_build_object('status','ready','review',pg_catalog.jsonb_build_object(
    'decisionId',d.decision_id,'reviewId',d.review_id,'action',d.action,'expectedModeVersion',d.expected_mode_version,
    'organizationLabel',v_name,'reviewExpiresAt',d.expires_at,'canReauthenticateWithPassword',public.current_user_has_password()));
end
$$;
revoke all on function private.attendance_v2_setup_mode_decision_state(uuid,uuid,boolean)
  from public,anon,authenticated,service_role,mcp_import;

create function public.review_attendance_v2_setup_mode_decision(p_org_id uuid,p_decision_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_setup_mode_decision_state(p_org_id,p_decision_id,false);
$$;

create function public.apply_attendance_v2_setup_mode_decision(p_org_id uuid,p_decision_id uuid,p_review_id uuid,p_reauth_token text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  d private.attendance_v2_setup_mode_decisions%rowtype;
  v_state jsonb;
  v_to text;
  v_next bigint;
  v_finish timestamptz;
  v_held constant jsonb := '{"status":"held"}'::jsonb;
begin
  v_state := private.attendance_v2_setup_mode_decision_state(p_org_id,p_decision_id,true);
  if v_state->>'status'='denied' then return v_state; end if;
  if v_state->>'status' is distinct from 'ready'
    or (v_state->'review'->>'reviewId')::uuid is distinct from p_review_id
    or (v_state->'review'->>'canReauthenticateWithPassword')::boolean is distinct from true then return v_held; end if;
  select * into strict d from private.attendance_v2_setup_mode_decisions
    where (organization_id,decision_id,review_id)=(p_org_id,p_decision_id,p_review_id);
  v_to := case d.action when 'start' then 'setup-only' when 'finish' then 'off' end;
  begin
    if not private.consume_attendance_v2_bound_reauth('attendance_v2_setup_mode_decision',p_org_id,p_decision_id,null,p_review_id,p_reauth_token)
      then return v_held; end if;
    update private.attendance_v2_office_controls c set mode=v_to
      where c.organization_id=p_org_id and c.state_version=d.expected_mode_version
        and c.mode=(case d.action when 'start' then 'off' else 'setup-only' end)
      returning c.state_version into v_next;
    if v_next is null or v_next=d.expected_mode_version then
      raise check_violation using message='attendance setup decision unavailable';
    end if;
    insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
    values(p_org_id,d.operator_actor_id,'attendance_v2.setup-mode.'||d.action,'attendance_v2_setup_mode',p_org_id::text,
      auth.jwt()->>'session_id',d.decision_id::text,'success',
      pg_catalog.jsonb_build_object('previousModeVersion',d.expected_mode_version,'modeVersion',v_next));
    v_finish := pg_catalog.clock_timestamp();
    if v_finish>=d.expires_at or not private.attendance_v2_privilege_session_at(v_finish)
      or not private.attendance_v2_setup_mode_attestations_current(d,v_finish) then
      raise check_violation using message='attendance setup decision unavailable';
    end if;
  exception when integrity_constraint_violation or invalid_transaction_state or serialization_failure or deadlock_detected then
    return v_held;
  end;
  return pg_catalog.jsonb_build_object('status','applied','reviewId',d.review_id,'modeVersion',v_next);
end
$$;
revoke all on function public.review_attendance_v2_setup_mode_decision(uuid,uuid),
  public.apply_attendance_v2_setup_mode_decision(uuid,uuid,uuid,text)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.review_attendance_v2_setup_mode_decision(uuid,uuid),
  public.apply_attendance_v2_setup_mode_decision(uuid,uuid,uuid,text) to authenticated;
