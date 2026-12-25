-- #510 narrow Web human-control-plane for non-personal office settings only.
-- #509 (00205) owns the shared two-purpose reauth columns/private consumer.
-- No initial authority, approved decision, account, or scope is seeded.
create table private.attendance_v2_privilege_office_reviews (
  review_id uuid primary key default pg_catalog.gen_random_uuid(),
  decision_id uuid not null unique,
  mode_version bigint not null check (mode_version between 1 and 9007199254740991),
  -- The guarded immutable source rows are validated after the same employer lock.
  -- Foreign keys would replace the original ledgers' explicit truncate guards
  -- with cross-table truncate semantics. No public path can mutate either side.
  basis_version bigint check (basis_version between 1 and 9007199254740991),
  replaces_version bigint check (replaces_version between 1 and 9007199254740991),
  scope_from date not null,
  scope_until date not null check (scope_until > scope_from),
  valid_from date not null,
  valid_until date not null check (valid_until > valid_from),
  -- Explicit labels from the independently verified case, not synthesized
  -- from an owner role, inferred employer name or client-provided preview.
  employer_label text not null check (employer_label=pg_catalog.btrim(employer_label) and char_length(employer_label) between 1 and 120 and employer_label !~ '[[:cntrl:]]'),
  office_label text not null check (office_label=pg_catalog.btrim(office_label) and char_length(office_label) between 1 and 120 and office_label !~ '[[:cntrl:]]'),
  recipient_label text not null check (recipient_label=pg_catalog.btrim(recipient_label) and char_length(recipient_label) between 1 and 120 and recipient_label !~ '[[:cntrl:]]'),
  registered_at timestamptz not null default pg_catalog.clock_timestamp(),
  expires_at timestamptz not null check (expires_at > registered_at)
);
alter table private.attendance_v2_privilege_office_reviews enable row level security;
alter table private.attendance_v2_privilege_office_reviews force row level security;
revoke all on table private.attendance_v2_privilege_office_reviews from public, anon, authenticated, service_role, mcp_import;
create trigger attendance_v2_privilege_office_reviews_immutable before update or delete
  on private.attendance_v2_privilege_office_reviews for each row execute function private.attendance_v2_privilege_immutable();
create trigger attendance_v2_privilege_office_reviews_no_truncate before truncate
  on private.attendance_v2_privilege_office_reviews for each statement execute function private.attendance_v2_privilege_immutable();

-- A separately verified employer decision and its office binding are prerequisites.
-- Review packages are registered only by the private administration boundary;
-- no application role (including the V1 owner, service role or MCP) may create them.
create function private.attendance_v2_privilege_office_review_validate()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  d private.attendance_v2_privilege_decisions%rowtype;
  b private.attendance_v2_privilege_bindings%rowtype;
  v_now timestamptz;
  v_mode bigint;
  v_kind text;
begin
  select * into strict d from private.attendance_v2_privilege_decisions where decision_id=new.decision_id;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=d.employer_id for no key update;
  select state_version into strict v_mode from private.attendance_v2_office_controls where organization_id=d.organization_id for share;
  select * into strict b from private.attendance_v2_privilege_bindings where version=d.binding_version;
  v_now := pg_catalog.clock_timestamp();
  v_kind := case d.action
    when 'initial' then 'responsible' when 'replace' then 'responsible' when 'recover' then 'responsible' when 'end-responsible' then 'responsible'
    when 'delegate' then 'delegation' when 'revoke-delegation' then 'delegation'
    when 'issue' then 'grant' when 'revoke-grant' then 'grant'
  end;
  if v_kind is null or b.binding_kind is distinct from 'office-settings'
    or (b.organization_id,b.employer_id) is distinct from (d.organization_id,d.employer_id)
    or d.subject_person_id is not null
    or (v_kind='responsible' and (d.operation is not null or d.relation is not null or new.basis_version is not null))
    or (v_kind<>'responsible' and (d.operation is distinct from 'read-office-settings' or d.relation is distinct from 'office' or new.basis_version is null))
    or ((d.action in ('replace','end-responsible','revoke-delegation','revoke-grant')) <> (new.replaces_version is not null))
    or new.mode_version is distinct from v_mode or new.expires_at > d.expires_at or new.expires_at <= v_now
    or new.scope_from<b.valid_from or new.scope_until>b.valid_until or new.valid_from<b.valid_from or new.valid_until>b.valid_until
    or (new.basis_version is not null and not exists(select 1 from private.attendance_v2_privilege_events e
      where e.version=new.basis_version and e.organization_id=d.organization_id and e.employer_id=d.employer_id
        and e.binding_version=d.binding_version and e.kind in ('responsible','delegation')))
    or (new.replaces_version is not null and not exists(select 1 from private.attendance_v2_privilege_events e
      where e.version=new.replaces_version and e.organization_id=d.organization_id and e.employer_id=d.employer_id
        and e.binding_version=d.binding_version and e.record_id=d.target_record_id and e.kind=v_kind
        and e.active and not exists(select 1 from private.attendance_v2_privilege_events r where r.replaces_version=e.version)))
  then raise exception using errcode='23514',message='attendance privilege review unavailable'; end if;
  new.registered_at := v_now;
  return new;
end
$$;
create trigger attendance_v2_privilege_office_review_validate before insert
  on private.attendance_v2_privilege_office_reviews for each row execute function private.attendance_v2_privilege_office_review_validate();
revoke all on function private.attendance_v2_privilege_office_review_validate() from public, anon, authenticated, service_role, mcp_import;

-- Same browser cookie session and canonical human as the sealed decision.
-- Retain #535 employer -> office controls -> session lock ordering. An
-- authority change that waited on these locks is checked at a fresh wall clock.
create function private.attendance_v2_privilege_office_review_state(p_org_id uuid,p_decision_id uuid)
returns jsonb language plpgsql volatile security invoker set search_path = '' as $$
declare
  d private.attendance_v2_privilege_decisions%rowtype;
  r private.attendance_v2_privilege_office_reviews%rowtype;
  v_actor uuid := auth.uid();
  v_now timestamptz;
  v_mode text;
  v_version bigint;
  v_is_revoke boolean;
  issuer private.attendance_v2_privilege_events%rowtype;
  v_denied constant jsonb := '{"status":"denied"}'::jsonb;
  v_held constant jsonb := '{"status":"held"}'::jsonb;
begin
  if v_actor is null or p_org_id is null or p_decision_id is null
    or auth.role() is distinct from 'authenticated' or (auth.jwt()->>'client_id') is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return v_denied; end if;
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
  if not found then return v_denied; end if;
  v_is_revoke := d.action in ('end-responsible','revoke-delegation','revoke-grant');
  if v_version is distinct from r.mode_version or (not v_is_revoke and v_mode is distinct from 'formal')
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
revoke all on function private.attendance_v2_privilege_office_review_state(uuid,uuid) from public, anon, authenticated, service_role, mcp_import;

create function public.review_attendance_v2_privilege_office_decision(p_org_id uuid,p_decision_id uuid)
returns jsonb language sql volatile security definer set search_path = '' as $$
  select private.attendance_v2_privilege_office_review_state(p_org_id,p_decision_id);
$$;

create function public.apply_attendance_v2_privilege_office_decision(
  p_org_id uuid,p_decision_id uuid,p_review_id uuid,p_reauth_token text
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  d private.attendance_v2_privilege_decisions%rowtype;
  r private.attendance_v2_privilege_office_reviews%rowtype;
  v_state jsonb;
  v_kind text;
  v_is_revoke boolean;
  v_finish timestamptz;
  v_held constant jsonb := '{"status":"held"}'::jsonb;
begin
  v_state := private.attendance_v2_privilege_office_review_state(p_org_id,p_decision_id);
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

-- Authorized Web callers may obtain only a boolean admission for exactly one
-- active non-personal office grant; the existing private candidate reader is
-- unchanged. This isn't a settings value read, consent, or an MFA/OAuth path.
create function public.check_attendance_v2_office_settings_privilege(p_org_id uuid)
returns boolean language plpgsql volatile security definer set search_path = '' as $$
declare
  g private.attendance_v2_privilege_events%rowtype;
  v_actor uuid := auth.uid();
  v_today date := (pg_catalog.clock_timestamp() at time zone 'Asia/Tokyo')::date;
  v_count bigint;
  v_grant bigint;
  v_mode bigint;
  v_pin jsonb;
begin
  if p_org_id is null or v_actor is null or auth.role() is distinct from 'authenticated'
    or (auth.jwt()->>'client_id') is not null or not private.is_session_active()
    or public.is_org_member(p_org_id) is distinct from true then return false; end if;
  select pg_catalog.count(*),pg_catalog.min(e.version) into v_count,v_grant
    from private.attendance_v2_privilege_events e
    where e.organization_id=p_org_id and e.holder_actor_id=v_actor and e.kind='grant' and e.active
      and e.operation='read-office-settings' and e.relation='office' and e.scope_from<=v_today and e.scope_until>v_today
      and e.valid_from<=v_today and e.valid_until>v_today
      and not exists(select 1 from private.attendance_v2_privilege_events n where n.replaces_version=e.version);
  -- Never choose one legal employer, office or grant from an ambiguity.
  if v_count<>1 then return false; end if;
  select * into strict g from private.attendance_v2_privilege_events where version=v_grant;
  select c.state_version into v_mode from private.attendance_v2_office_controls c where c.organization_id=p_org_id;
  v_pin := private.attendance_v2_privilege_read_candidate(p_org_id,g.employer_id,g.version,g.binding_version,
    'read-office-settings','office',v_today,v_today+1,v_mode,v_today);
  if v_pin is null then return false; end if;
  -- Another grant for this organization may have been committed while we
  -- waited. The private reader holds the selected employer/mode/session locks.
  select pg_catalog.count(*) into v_count from private.attendance_v2_privilege_events e
    where e.organization_id=p_org_id and e.holder_actor_id=v_actor and e.kind='grant' and e.active
      and e.operation='read-office-settings' and e.relation='office' and e.scope_from<=v_today and e.scope_until>v_today
      and e.valid_from<=v_today and e.valid_until>v_today
      and not exists(select 1 from private.attendance_v2_privilege_events n where n.replaces_version=e.version);
  return v_count=1 and public.is_org_member(p_org_id) is true;
end
$$;

revoke all on function public.review_attendance_v2_privilege_office_decision(uuid,uuid),
  public.apply_attendance_v2_privilege_office_decision(uuid,uuid,uuid,text), public.check_attendance_v2_office_settings_privilege(uuid)
  from public, anon, authenticated, service_role, mcp_import;
grant execute on function public.review_attendance_v2_privilege_office_decision(uuid,uuid),
  public.apply_attendance_v2_privilege_office_decision(uuid,uuid,uuid,text), public.check_attendance_v2_office_settings_privilege(uuid)
  to authenticated;
