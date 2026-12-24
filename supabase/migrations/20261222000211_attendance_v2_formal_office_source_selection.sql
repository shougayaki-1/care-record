-- #284: a deliberately narrow, versioned source-selection register.
-- No accounts, data, decisions, grants, mode or runtime configuration are seeded.
-- Add one password purpose; prior sources, scopes and consumption are unchanged.
alter table public.reauth_grants drop constraint reauth_grants_purpose_check;
alter table public.reauth_grants add constraint reauth_grants_purpose_check check (purpose in (
  'owner_transfer', 'owner_add', 'organization_delete', 'external_secret_change', 'backup_restore',
  'account_password_change', 'account_email_change', 'account_delete', 'account_password_reset', 'mcp_connection',
  'attendance_v2_identity_setup_decision', 'attendance_v2_privilege_decision',
  'attendance_v2_identity_onboarding_review', 'attendance_v2_identity_onboarding_register',
  'attendance_v2_privilege_bootstrap_review', 'attendance_v2_privilege_bootstrap_register','attendance_v2_setup_mode_decision','attendance_v2_office_settings_grant_review','attendance_v2_office_source_selection_decision'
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
      'attendance_v2_identity_onboarding_register','attendance_v2_privilege_bootstrap_review','attendance_v2_privilege_bootstrap_register','attendance_v2_setup_mode_decision','attendance_v2_office_settings_grant_review','attendance_v2_office_source_selection_decision') then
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
        'attendance_v2_identity_onboarding_register','attendance_v2_privilege_bootstrap_review','attendance_v2_privilege_bootstrap_register','attendance_v2_setup_mode_decision','attendance_v2_office_settings_grant_review','attendance_v2_office_source_selection_decision')
      then p_mode_version is null and p_review_id is not null
      else false
    end, false) then return false; end if;

  -- The new settings purpose may wait on a concurrently held proof row.
  -- Sample proof validity after that wait, before the shared consume UPDATE.
  -- Other purposes retain the existing body and lock order.
  if p_purpose='attendance_v2_office_source_selection_decision' then
    perform 1 from public.reauth_grants g where g.user_id=v_actor and g.auth_session_id=v_session
      and g.purpose=p_purpose and g.attendance_v2_organization_id=p_organization_id
      and g.attendance_v2_decision_id=p_decision_id and g.attendance_v2_review_id=p_review_id
      and g.attendance_v2_mode_version is null and g.used_at is null
      and g.token_hash=pg_catalog.encode(extensions.digest(p_token,'sha256'),'hex') for update;
    if not found or not private.attendance_v2_privilege_session_at(pg_catalog.clock_timestamp()) then return false; end if;
  end if;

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

-- Cross-ledger pins are checked under the canonical employer lock, not FKs.
-- Existing protected ledgers retain their own native append-only/DDL guards.
create table private.attendance_v2_office_source_decisions (
  decision_id uuid primary key default pg_catalog.gen_random_uuid(),
  review_id uuid not null unique default pg_catalog.gen_random_uuid(),
  organization_id uuid not null,
  employer_id uuid not null,
  office_id uuid not null,
  binding_version bigint not null check (binding_version between 1 and 9007199254740991),
  grant_version bigint not null check (grant_version between 1 and 9007199254740991),
  mode_version bigint not null check (mode_version between 1 and 9007199254740991),
  action_actor_id uuid not null,
  office_label text not null check (office_label=pg_catalog.btrim(office_label) and char_length(office_label) between 1 and 120 and office_label !~ '[[:cntrl:]]'),
  approver_version bigint not null check (approver_version between 1 and 9007199254740991),
  approver_actor_id uuid not null,
  approver_person_id uuid not null,
  approval_basis_id uuid not null unique,
  rule_revision_id uuid not null,
  source_selection text not null check (source_selection in ('clock','care_records','manual')),
  effective_from date not null,
  effective_until date not null,
  expected_head bigint check (expected_head between 1 and 9007199254740991),
  supersedes_revision bigint check (supersedes_revision between 1 and 9007199254740991),
  evidence_checked_at timestamptz not null,
  recorded_at timestamptz not null,
  expires_at timestamptz not null,
  check (isfinite(effective_from) and isfinite(effective_until) and effective_from<effective_until),
  check (action_actor_id<>approver_actor_id),
  check (isfinite(evidence_checked_at) and evidence_checked_at<=recorded_at and expires_at>recorded_at and expires_at<=recorded_at+interval '30 minutes')
);
-- This row, not a reference from the protected intake, is the scope-bound
-- approval recorded by the separately authenticated responsible person.
create table private.attendance_v2_office_source_confirmations (
  decision_id uuid primary key references private.attendance_v2_office_source_decisions(decision_id),
  approver_actor_id uuid not null,
  approver_person_id uuid not null,
  approved_at timestamptz not null
);
create table private.attendance_v2_office_source_withdrawals (
  decision_id uuid primary key references private.attendance_v2_office_source_decisions(decision_id),
  withdrawal_basis_id uuid not null unique,
  withdrawn_at timestamptz not null
);
create table private.attendance_v2_office_source_revisions (
  revision bigint generated always as identity (minvalue 1 maxvalue 9007199254740991 no cycle) primary key,
  organization_id uuid not null,
  employer_id uuid not null,
  office_id uuid not null,
  decision_id uuid not null unique references private.attendance_v2_office_source_decisions(decision_id),
  source_selection text not null check (source_selection in ('clock','care_records','manual')),
  effective_from date not null,
  effective_until date not null,
  supersedes_revision bigint unique references private.attendance_v2_office_source_revisions(revision),
  recorded_at timestamptz not null,
  check (isfinite(effective_from) and isfinite(effective_until) and effective_from<effective_until)
);
create index attendance_v2_office_source_revisions_scope
  on private.attendance_v2_office_source_revisions(organization_id,employer_id,office_id,revision desc);
alter table private.attendance_v2_office_source_decisions enable row level security;
alter table private.attendance_v2_office_source_decisions force row level security;
alter table private.attendance_v2_office_source_confirmations enable row level security;
alter table private.attendance_v2_office_source_confirmations force row level security;
alter table private.attendance_v2_office_source_withdrawals enable row level security;
alter table private.attendance_v2_office_source_withdrawals force row level security;
alter table private.attendance_v2_office_source_revisions enable row level security;
alter table private.attendance_v2_office_source_revisions force row level security;
revoke all on private.attendance_v2_office_source_decisions,private.attendance_v2_office_source_confirmations,
  private.attendance_v2_office_source_withdrawals,private.attendance_v2_office_source_revisions from public,anon,authenticated,service_role,mcp_import;
revoke all on sequence private.attendance_v2_office_source_revisions_revision_seq from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_office_source_decisions_immutable before update or delete or truncate
  on private.attendance_v2_office_source_decisions for each statement execute function private.attendance_v2_privilege_immutable();
create trigger attendance_v2_office_source_confirmations_immutable before update or delete or truncate
  on private.attendance_v2_office_source_confirmations for each statement execute function private.attendance_v2_privilege_immutable();
create trigger attendance_v2_office_source_withdrawals_immutable before update or delete or truncate
  on private.attendance_v2_office_source_withdrawals for each statement execute function private.attendance_v2_privilege_immutable();
create trigger attendance_v2_office_source_revisions_immutable before update or delete or truncate
  on private.attendance_v2_office_source_revisions for each statement execute function private.attendance_v2_privilege_immutable();

-- #288 can discover the one current office binding only after independently
-- authorizing the canonical worker and workplace organization. The stock V1
-- workspace/organization ID is never accepted as an office assignment.
create function private.attendance_v2_office_source_scope(
  p_org uuid,p_employer uuid,p_from date,p_until date
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare b private.attendance_v2_privilege_bindings%rowtype; n bigint; v_version bigint; v_now timestamptz;
begin
  if p_org is null or p_employer is null or p_from is null or p_until is null
    or not pg_catalog.isfinite(p_from) or not pg_catalog.isfinite(p_until) or p_from>=p_until
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for share;
  if not found then return null; end if;
  v_now:=pg_catalog.clock_timestamp();
  select pg_catalog.count(*),pg_catalog.min(x.version) into n,v_version from private.attendance_v2_privilege_bindings x
    where x.organization_id=p_org and x.employer_id=p_employer and x.binding_kind='office-settings'
      and private.attendance_v2_privilege_binding_is_current(x.version,v_now);
  if n<>1 then return null; end if;
  select * into strict b from private.attendance_v2_privilege_bindings x where x.version=v_version;
  if b.valid_from>p_from or b.valid_until<p_until then return null; end if;
  return pg_catalog.jsonb_build_object('officeId',b.office_id,'bindingVersion',b.version);
end
$$;

-- Scope/authentication applies to callers, independently of this private
-- resolver. It emits no worker/card/payroll information or approval evidence.
-- Head and selected revision are separate: an adjacent policy can advance the
-- head without changing which exact historical rule applies to a past date.
create function private.resolve_attendance_v2_office_source_selection(
  p_org uuid,p_employer uuid,p_office uuid,p_from date,p_until date,p_expected_mode_version bigint
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v_scope jsonb; v_mode bigint; n bigint; v_revision bigint; v_head bigint; r private.attendance_v2_office_source_revisions%rowtype;
begin
  if p_expected_mode_version is null or p_office is null then return '{"status":"held"}'::jsonb; end if;
  v_scope:=private.attendance_v2_office_source_scope(p_org,p_employer,p_from,p_until);
  if v_scope is null or v_scope->>'officeId' is distinct from p_office::text then return '{"status":"held"}'::jsonb; end if;
  select c.state_version into v_mode from private.attendance_v2_office_controls c where c.organization_id=p_org and c.mode='formal' for share;
  if v_mode is distinct from p_expected_mode_version then return '{"status":"held"}'::jsonb; end if;
  select pg_catalog.max(q.revision) into v_head from private.attendance_v2_office_source_revisions q
    where (q.organization_id,q.employer_id,q.office_id)=(p_org,p_employer,p_office);
  select pg_catalog.count(*),pg_catalog.min(q.revision) into n,v_revision from private.attendance_v2_office_source_revisions q
    where (q.organization_id,q.employer_id,q.office_id)=(p_org,p_employer,p_office)
      and q.effective_from<p_until and p_from<q.effective_until
      and not exists(select 1 from private.attendance_v2_office_source_revisions newer where newer.supersedes_revision=q.revision);
  if n=0 then return '{"status":"unconfigured"}'::jsonb; end if;
  if n<>1 then return '{"status":"held"}'::jsonb; end if;
  select * into strict r from private.attendance_v2_office_source_revisions q where q.revision=v_revision;
  if r.effective_from>p_from or r.effective_until<p_until then return '{"status":"held"}'::jsonb; end if;
  return pg_catalog.jsonb_build_object('status','configured','sourceSelection',r.source_selection,'selectionRevision',r.revision,
    'headVersion',v_head,'from',r.effective_from,'until',r.effective_until);
end
$$;

-- Same effective interval can be deliberately replaced before the interval
-- starts (or on day one); adjacent intervals get distinct revisions. Editing
-- an elapsed interval is a different reviewed adjustment/settlement workflow.
-- A partial overlap never silently widens or splits old settings.
create function private.attendance_v2_office_source_accepts_change(
  d private.attendance_v2_office_source_decisions,p_at timestamptz
) returns boolean language sql stable security invoker set search_path='' as $$
  select coalesce(d.effective_from >= (p_at at time zone 'Asia/Tokyo')::date
    and d.evidence_checked_at<=p_at and d.recorded_at<=p_at and p_at<d.expires_at
    and d.expected_head is not distinct from (
      select pg_catalog.max(r.revision) from private.attendance_v2_office_source_revisions r
      where (r.organization_id,r.employer_id,r.office_id)=(d.organization_id,d.employer_id,d.office_id))
    and not exists(select 1 from private.attendance_v2_office_source_withdrawals w where w.decision_id=d.decision_id)
    and not exists(select 1 from private.attendance_v2_office_source_revisions r where r.decision_id=d.decision_id)
    and not exists(select 1 from private.attendance_v2_office_source_revisions r
      where (r.organization_id,r.employer_id,r.office_id)=(d.organization_id,d.employer_id,d.office_id)
        and r.effective_from<d.effective_until and d.effective_from<r.effective_until
        and r.revision is distinct from d.supersedes_revision
        and not exists(select 1 from private.attendance_v2_office_source_revisions n where n.supersedes_revision=r.revision))
    and (d.supersedes_revision is null or exists(select 1 from private.attendance_v2_office_source_revisions r
      where (r.revision,r.organization_id,r.employer_id,r.office_id,r.effective_from,r.effective_until)
         =(d.supersedes_revision,d.organization_id,d.employer_id,d.office_id,d.effective_from,d.effective_until)
        and not exists(select 1 from private.attendance_v2_office_source_revisions n where n.supersedes_revision=r.revision))),false)
$$;

create function private.attendance_v2_office_source_independent_basis_at(
  d private.attendance_v2_office_source_decisions,g private.attendance_v2_privilege_events,p_at timestamptz
) returns boolean language sql stable security invoker set search_path='' as $$
  select coalesce((g.version,g.organization_id,g.employer_id,g.holder_actor_id,g.binding_version,g.operation,g.relation,g.kind)
    =(d.grant_version,d.organization_id,d.employer_id,d.action_actor_id,d.binding_version,'configure-office-settings','office','grant')
    and g.holder_person_id<>d.approver_person_id and d.effective_from>=g.scope_from and d.effective_until<=g.scope_until
    and exists(select 1 from auth.users u join public.organization_members m on (m.organization_id,m.user_id)=(d.organization_id,u.id)
      where u.id=d.action_actor_id and u.deleted_at is null and coalesce(u.banned_until<=p_at,true))
    and private.attendance_v2_privilege_actor_is_current(g.employer_id,g.holder_staff_id,g.holder_actor_id,g.holder_person_id,
      g.holder_account_version,g.holder_authority_version,g.holder_incident_version,p_at)
    and private.attendance_v2_privilege_bootstrap_assignment(d.organization_id,d.employer_id,g.holder_staff_id,g.holder_actor_id,p_at,false) is not null
    and exists(select 1 from private.attendance_v2_privilege_current_event(g.basis_version,p_at) i
      where i.kind='responsible' and (i.organization_id,i.employer_id,i.binding_version)=(g.organization_id,g.employer_id,g.binding_version)
        and private.attendance_v2_privilege_actor_is_current(i.employer_id,i.holder_staff_id,i.holder_actor_id,i.holder_person_id,
          i.holder_account_version,i.holder_authority_version,i.holder_incident_version,p_at))
    and exists(select 1 from private.attendance_v2_office_grant_sources s
      join private.attendance_v2_office_grant_confirmations c on (c.case_id,c.source_id,c.source_version)=(s.case_id,s.source_id,s.version)
      where s.case_id=g.decision_id and not exists(select 1 from private.attendance_v2_office_grant_source_withdrawals w where w.source_id=s.source_id))
    and exists(select 1 from private.attendance_v2_privilege_current_event(d.approver_version,p_at) a
      join private.attendance_v2_privilege_bindings b on b.version=a.binding_version
      join auth.users u on u.id=a.holder_actor_id and u.deleted_at is null and coalesce(u.banned_until<=p_at,true)
      join public.organization_members m on (m.organization_id,m.user_id)=(d.organization_id,a.holder_actor_id)
      where a.kind='responsible' and a.holder_actor_id=d.approver_actor_id and a.holder_actor_id<>g.holder_actor_id
        and a.holder_person_id=d.approver_person_id
        and (a.organization_id,a.employer_id,b.office_id,b.binding_kind)=(d.organization_id,d.employer_id,d.office_id,'office-settings')
        and a.scope_from<=d.effective_from and a.scope_until>=d.effective_until
        and private.attendance_v2_privilege_binding_is_current(a.binding_version,p_at)
        and private.attendance_v2_privilege_bootstrap_assignment(d.organization_id,d.employer_id,a.holder_staff_id,a.holder_actor_id,p_at,false) is not null
        and private.attendance_v2_privilege_actor_is_current(a.employer_id,a.holder_staff_id,a.holder_actor_id,a.holder_person_id,
          a.holder_account_version,a.holder_authority_version,a.holder_incident_version,p_at)),false)
$$;

-- Protected intake of a proposed decision and references to sealed documents.
-- The document UUIDs are not proof of approval. Only the named responsible
-- person can create the separate confirmation below, before the intended
-- configure grantee may activate the immutable decision in the Web route.
create function private.record_attendance_v2_office_source_decision(
  p_org uuid,p_office uuid,p_employer uuid,p_binding bigint,p_grant bigint,p_mode bigint,
  p_approver bigint,p_approval_basis uuid,p_rule_revision uuid,p_evidence_checked_at timestamptz,p_expires_at timestamptz,
  p_office_label text,p_source_selection text,p_from date,p_until date,p_expected_head bigint,p_supersedes_revision bigint
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare d private.attendance_v2_office_source_decisions%rowtype; g private.attendance_v2_privilege_events%rowtype;
  a private.attendance_v2_privilege_events%rowtype; v_scope jsonb; v_now timestamptz; v_mode bigint;
begin
  if p_org is null or p_employer is null or p_office is null or p_binding is null or p_grant is null or p_mode is null
    or p_approver is null or p_approval_basis is null or p_rule_revision is null or p_evidence_checked_at is null or p_expires_at is null
    or p_office_label is null or p_office_label<>pg_catalog.btrim(p_office_label) or pg_catalog.length(p_office_label) not between 1 and 120
    or p_office_label ~ '[[:cntrl:]]' or p_source_selection is null or p_source_selection not in ('clock','care_records','manual') or p_from is null or p_until is null
    or (p_expected_head is not null and p_expected_head not between 1 and 9007199254740991)
    or (p_supersedes_revision is not null and p_supersedes_revision not between 1 and 9007199254740991)
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for no key update;
  if not found then return null; end if;
  select c.state_version into v_mode from private.attendance_v2_office_controls c where c.organization_id=p_org and c.mode='formal' for share;
  if v_mode is distinct from p_mode then return null; end if;
  v_scope:=private.attendance_v2_office_source_scope(p_org,p_employer,p_from,p_until);
  if v_scope is null or (v_scope->>'officeId',v_scope->>'bindingVersion') is distinct from (p_office::text,p_binding::text) then return null; end if;
  v_now:=pg_catalog.clock_timestamp();
  g:=private.attendance_v2_privilege_current_event(p_grant,v_now);
  a:=private.attendance_v2_privilege_current_event(p_approver,v_now);
  if g.version is null or a.version is null or p_evidence_checked_at>v_now or p_expires_at<=v_now or p_expires_at>v_now+interval '30 minutes' then return null; end if;
  d:=row(pg_catalog.gen_random_uuid(),pg_catalog.gen_random_uuid(),p_org,p_employer,p_office,p_binding,p_grant,p_mode,
    g.holder_actor_id,p_office_label,p_approver,a.holder_actor_id,a.holder_person_id,p_approval_basis,p_rule_revision,p_source_selection,p_from,p_until,
    p_expected_head,p_supersedes_revision,p_evidence_checked_at,v_now,p_expires_at)::private.attendance_v2_office_source_decisions;
  if not private.attendance_v2_office_source_independent_basis_at(d,g,v_now)
    or not private.attendance_v2_office_source_accepts_change(d,v_now) then return null; end if;
  begin
    insert into private.attendance_v2_office_source_decisions select d.*;
    insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome,details)
      values(p_org,'attendance_v2.office_source.review_recorded','attendance_v2_office_source_decision',d.decision_id::text,d.decision_id::text,'success',
        pg_catalog.jsonb_build_object('approvalBasisId',p_approval_basis,'responsibleVersion',p_approver));
  exception when integrity_constraint_violation then return null;
  end;
  return d.decision_id;
end
$$;

-- Protected revocation of a still-pending true approval. It cannot reverse a
-- published setting or delete its receipt; the adjustment workflow is separate.
create function private.withdraw_attendance_v2_office_source_decision(p_org uuid,p_decision uuid,p_basis uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare d private.attendance_v2_office_source_decisions%rowtype;
begin
  if p_org is null or p_decision is null or p_basis is null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return false; end if;
  select * into d from private.attendance_v2_office_source_decisions r where (r.organization_id,r.decision_id)=(p_org,p_decision);
  if not found or d.approval_basis_id=p_basis then return false; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=d.employer_id for no key update;
  if not found or exists(select 1 from private.attendance_v2_office_source_revisions r where r.decision_id=p_decision) then return false; end if;
  begin
    insert into private.attendance_v2_office_source_withdrawals(decision_id,withdrawal_basis_id,withdrawn_at)
      values(p_decision,p_basis,pg_catalog.clock_timestamp());
    insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome,details)
      values(p_org,'attendance_v2.office_source.review_withdrawn','attendance_v2_office_source_decision',p_decision::text,p_basis::text,'success',
        pg_catalog.jsonb_build_object('withdrawalBasisId',p_basis));
  exception when integrity_constraint_violation then return false;
  end;
  return true;
end
$$;

create function private.attendance_v2_office_source_decision_state(p_org uuid,p_decision uuid)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare d private.attendance_v2_office_source_decisions%rowtype; g private.attendance_v2_privilege_events%rowtype;
  c private.attendance_v2_office_source_confirmations%rowtype; v_approver_staff uuid; v_writer_staff uuid; v_stage text; v_mode bigint; v_pin jsonb;
  v_scope jsonb; v_now timestamptz; v_previous text; v_actor uuid:=auth.uid();
begin
  if p_org is null or p_decision is null or v_actor is null or auth.role() is distinct from 'authenticated'
    or auth.jwt()->>'client_id' is not null or not private.is_session_active()
    or public.is_org_member(p_org) is distinct from true then return '{"status":"denied"}'::jsonb; end if;
  select * into d from private.attendance_v2_office_source_decisions x
    where (x.organization_id,x.decision_id)=(p_org,p_decision) and v_actor in (x.action_actor_id,x.approver_actor_id);
  if not found then return '{"status":"denied"}'::jsonb; end if;
  if v_actor=d.approver_actor_id then
    v_stage:='approve';
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=d.employer_id for share;
    select p.state_version into v_mode from private.attendance_v2_office_controls p where p.organization_id=p_org and p.mode='formal' for share;
    if v_mode is distinct from d.mode_version or not private.attendance_v2_privilege_lock_session() then return '{"status":"denied"}'::jsonb; end if;
    perform 1 from auth.users u where u.id=v_actor and u.deleted_at is null for share;
    if not found then return '{"status":"denied"}'::jsonb; end if;
    perform 1 from public.organization_members m where (m.organization_id,m.user_id)=(p_org,v_actor) for share;
    if not found then return '{"status":"denied"}'::jsonb; end if;
  else
    v_stage:='apply';
    v_pin:=private.resolve_attendance_v2_office_settings_authority(d.organization_id,d.office_id,d.employer_id,
      d.binding_version,d.grant_version,d.mode_version,'configure-office-settings',d.effective_from,d.effective_until);
    if v_pin is null then return '{"status":"denied"}'::jsonb; end if;
  end if;
  -- Lock the authenticated principals and the designated employer actor's
  -- actual scoped assignment before sampling the final clock.
  perform 1 from auth.users u where u.id in (d.action_actor_id,d.approver_actor_id) order by u.id for share;
  perform 1 from public.organization_members m where m.organization_id=p_org
    and m.user_id in (d.action_actor_id,d.approver_actor_id) order by m.user_id for share;
  select q.holder_staff_id into v_approver_staff from private.attendance_v2_privilege_events q where q.version=d.approver_version;
  select q.holder_staff_id into v_writer_staff from private.attendance_v2_privilege_events q where q.version=d.grant_version;
  perform private.attendance_v2_privilege_bootstrap_lock_assignment_sources(d.organization_id,d.employer_id,
    private.attendance_v2_privilege_bootstrap_assignment(d.organization_id,d.employer_id,v_approver_staff,d.approver_actor_id,pg_catalog.clock_timestamp(),false),
    private.attendance_v2_privilege_bootstrap_assignment(d.organization_id,d.employer_id,v_writer_staff,d.action_actor_id,pg_catalog.clock_timestamp(),false));
  v_scope:=private.attendance_v2_office_source_scope(d.organization_id,d.employer_id,d.effective_from,d.effective_until);
  v_now:=pg_catalog.clock_timestamp();
  g:=private.attendance_v2_privilege_current_event(d.grant_version,v_now);
  select * into c from private.attendance_v2_office_source_confirmations x where x.decision_id=d.decision_id;
  if not private.attendance_v2_office_source_independent_basis_at(d,g,v_now) then return '{"status":"denied"}'::jsonb; end if;
  if v_scope is null or (v_scope->>'officeId',v_scope->>'bindingVersion') is distinct from (d.office_id::text,d.binding_version::text)
    or not private.attendance_v2_office_source_accepts_change(d,v_now)
    or not private.attendance_v2_privilege_session_at(v_now)
    or (v_stage='approve' and c.decision_id is not null)
    or (v_stage='apply' and ((c.approver_actor_id,c.approver_person_id) is distinct from (d.approver_actor_id,d.approver_person_id)
      or c.approved_at is null or c.approved_at<d.recorded_at or c.approved_at>v_now)) then return '{"status":"held"}'::jsonb; end if;
  select r.source_selection into v_previous from private.attendance_v2_office_source_revisions r where r.revision=d.supersedes_revision;
  return pg_catalog.jsonb_build_object('status','ready','review',pg_catalog.jsonb_build_object(
    'stage',v_stage,'organizationId',d.organization_id,'officeId',d.office_id,'officeLabel',d.office_label,'decisionId',d.decision_id,'reviewId',d.review_id,
    'expectedHeadVersion',d.expected_head,'supersedesRevision',d.supersedes_revision,'previousSource',v_previous,
    'sourceSelection',d.source_selection,'from',d.effective_from,'until',d.effective_until,'ruleRevisionId',d.rule_revision_id,
    'approvalBasisId',d.approval_basis_id,'approvedAt',c.approved_at,'reviewExpiresAt',d.expires_at,
    'canReauthenticateWithPassword',coalesce(public.current_user_has_password(),false)));
end
$$;

create function public.review_attendance_v2_office_source_selection(p_org_id uuid,p_decision_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_office_source_decision_state(p_org_id,p_decision_id)
$$;

create function public.approve_attendance_v2_office_source_selection(
  p_org_id uuid,p_decision_id uuid,p_review_id uuid,p_reauth_token text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare d private.attendance_v2_office_source_decisions%rowtype; v_state jsonb; v_at timestamptz;
begin
  if p_org_id is null or p_decision_id is null or p_review_id is null or auth.uid() is null
    or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or not private.is_session_active() or public.is_org_member(p_org_id) is distinct from true
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return '{"status":"denied"}'::jsonb; end if;
  select * into d from private.attendance_v2_office_source_decisions x
    where (x.organization_id,x.decision_id,x.approver_actor_id,x.review_id)=(p_org_id,p_decision_id,auth.uid(),p_review_id);
  if not found then return '{"status":"denied"}'::jsonb; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=d.employer_id for no key update;
  if not found then return '{"status":"held"}'::jsonb; end if;
  v_state:=private.attendance_v2_office_source_decision_state(p_org_id,p_decision_id);
  if v_state->>'status' is distinct from 'ready' then return v_state; end if;
  if v_state->'review'->>'stage' is distinct from 'approve' or v_state->'review'->>'reviewId' is distinct from p_review_id::text
    or v_state->'review'->>'canReauthenticateWithPassword' is distinct from 'true' then return '{"status":"held"}'::jsonb; end if;
  begin
    if not private.consume_attendance_v2_bound_reauth('attendance_v2_office_source_selection_decision',p_org_id,p_decision_id,
      null,p_review_id,p_reauth_token) then return '{"status":"held"}'::jsonb; end if;
    if private.attendance_v2_office_source_decision_state(p_org_id,p_decision_id) is distinct from v_state then
      raise check_violation using message='office source selection unavailable';
    end if;
    v_at:=pg_catalog.clock_timestamp();
    insert into private.attendance_v2_office_source_confirmations(decision_id,approver_actor_id,approver_person_id,approved_at)
      values(d.decision_id,d.approver_actor_id,d.approver_person_id,v_at);
    insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
      values(p_org_id,auth.uid(),'attendance_v2.office_source.approved','attendance_v2_office_source_decision',d.decision_id::text,
        auth.jwt()->>'session_id',p_review_id::text,'success',pg_catalog.jsonb_build_object('responsibleVersion',d.approver_version));
    v_at:=pg_catalog.clock_timestamp();
    if not private.attendance_v2_privilege_session_at(v_at)
      or not private.attendance_v2_office_source_accepts_change(d,v_at)
      or not private.attendance_v2_office_source_independent_basis_at(d,private.attendance_v2_privilege_current_event(d.grant_version,v_at),v_at) then
      raise check_violation using message='office source selection unavailable';
    end if;
  exception when integrity_constraint_violation then return '{"status":"held"}'::jsonb;
  end;
  return pg_catalog.jsonb_build_object('status','confirmed','reviewId',p_review_id);
end
$$;

create function public.apply_attendance_v2_office_source_selection(
  p_org_id uuid,p_decision_id uuid,p_review_id uuid,p_reauth_token text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare d private.attendance_v2_office_source_decisions%rowtype; v_state jsonb; v_revision bigint; v_now timestamptz; v_pin jsonb;
  g private.attendance_v2_privilege_events%rowtype;
begin
  if p_org_id is null or p_decision_id is null or p_review_id is null or auth.uid() is null
    or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or not private.is_session_active() or public.is_org_member(p_org_id) is distinct from true
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return '{"status":"denied"}'::jsonb; end if;
  select * into d from private.attendance_v2_office_source_decisions x
    where (x.organization_id,x.decision_id,x.action_actor_id,x.review_id)=(p_org_id,p_decision_id,auth.uid(),p_review_id);
  if not found then return '{"status":"denied"}'::jsonb; end if;
  -- Serializes scope, compare-and-swap, prior/current decision and audit. The
  -- same lock protects identity and the authoritative privilege writer.
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=d.employer_id for no key update;
  if not found then return '{"status":"held"}'::jsonb; end if;
  v_state:=private.attendance_v2_office_source_decision_state(p_org_id,p_decision_id);
  if v_state->>'status' is distinct from 'ready' then return v_state; end if;
  if v_state->'review'->>'stage' is distinct from 'apply' or v_state->'review'->>'reviewId' is distinct from p_review_id::text
    or v_state->'review'->>'canReauthenticateWithPassword' is distinct from 'true' then return '{"status":"held"}'::jsonb; end if;
  begin
    if not private.consume_attendance_v2_bound_reauth('attendance_v2_office_source_selection_decision',p_org_id,p_decision_id,
      null,p_review_id,p_reauth_token) then return '{"status":"held"}'::jsonb; end if;
    -- Re-evaluate even after a wait for the single-use proof. A stale token or
    -- scope cannot consume the decision and must roll back with this write.
    v_pin:=private.resolve_attendance_v2_office_settings_authority(d.organization_id,d.office_id,d.employer_id,
      d.binding_version,d.grant_version,d.mode_version,'configure-office-settings',d.effective_from,d.effective_until);
    v_now:=pg_catalog.clock_timestamp();
    g:=private.attendance_v2_privilege_current_event(d.grant_version,v_now);
    if v_pin is null or not private.attendance_v2_office_source_accepts_change(d,v_now)
      or not private.attendance_v2_office_source_independent_basis_at(d,g,v_now)
      or not private.attendance_v2_privilege_session_at(v_now) then
      raise exception using errcode='23514',message='office source selection unavailable';
    end if;
    insert into private.attendance_v2_office_source_revisions(organization_id,employer_id,office_id,decision_id,source_selection,
      effective_from,effective_until,supersedes_revision,recorded_at)
      values(d.organization_id,d.employer_id,d.office_id,d.decision_id,d.source_selection,d.effective_from,d.effective_until,d.supersedes_revision,v_now)
      returning revision into v_revision;
    insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
      values(p_org_id,auth.uid(),'attendance_v2.office_source.applied','attendance_v2_office_source_revision',v_revision::text,auth.jwt()->>'session_id',p_review_id::text,'success',
        pg_catalog.jsonb_build_object('decisionId',d.decision_id,'selectionRevision',v_revision,'supersedesRevision',d.supersedes_revision,
          'effectiveFrom',d.effective_from,'effectiveUntil',d.effective_until,'ruleRevisionId',d.rule_revision_id,
          'responsibleVersion',d.approver_version,'approvalBasisId',d.approval_basis_id));
    v_now:=pg_catalog.clock_timestamp();
    if v_now>=d.expires_at or (v_now at time zone 'Asia/Tokyo')::date>d.effective_from
      or not private.attendance_v2_privilege_session_at(v_now)
      or not private.attendance_v2_office_source_independent_basis_at(d,private.attendance_v2_privilege_current_event(d.grant_version,v_now),v_now) then
      raise exception using errcode='23514',message='office source selection unavailable';
    end if;
  exception when integrity_constraint_violation then return '{"status":"held"}'::jsonb;
  end;
  return pg_catalog.jsonb_build_object('status','applied','reviewId',p_review_id,'selectionRevision',v_revision);
end
$$;

-- The explicit office is a scope selector only. Unknown/mismatched/unauthorized
-- office never reaches a setting lookup or discloses an empty count/name.
-- Do not expose approver identity/approval basis with nonpersonal settings.
create function public.read_attendance_v2_office_source_selection(p_org_id uuid,p_office_id uuid,p_on_date date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v_pin jsonb; v_second jsonb; v_base jsonb; v_employer uuid; v_history jsonb; v_office_label text;
begin
  if p_org_id is null or p_office_id is null or p_on_date is null or not pg_catalog.isfinite(p_on_date)
    or p_on_date < date '0001-01-01' or p_on_date > date '9999-12-31'
    then return '{"status":"denied"}'::jsonb; end if;
  v_pin:=private.authorize_attendance_v2_office_settings_current(p_org_id,p_office_id,'read-office-settings',p_on_date,p_on_date+1);
  if v_pin is null then return '{"status":"denied"}'::jsonb; end if;
  v_employer:=(v_pin->>'employerId')::uuid;
  v_base:=private.resolve_attendance_v2_office_source_selection(p_org_id,v_employer,p_office_id,p_on_date,p_on_date+1,(v_pin->>'modeVersion')::bigint);
  if v_base->>'status'='held' then return v_base; end if;
  -- Keep the largest 25 versions of this authorized date only, not organization
  -- history. Newest order uses a DB-generated sequence, not approval clocks.
  select coalesce(pg_catalog.jsonb_agg(h.value order by h.revision desc),'[]'::jsonb) into v_history from (
    select q.revision,pg_catalog.jsonb_build_object('revision',q.revision,'sourceSelection',q.source_selection,
      'from',q.effective_from,'until',q.effective_until,'recordedAt',q.recorded_at,'approvedAt',c.approved_at,
      'ruleRevisionId',d.rule_revision_id) as value
    from private.attendance_v2_office_source_revisions q join private.attendance_v2_office_source_decisions d on d.decision_id=q.decision_id
    join private.attendance_v2_office_source_confirmations c on c.decision_id=d.decision_id
    where (q.organization_id,q.employer_id,q.office_id)=(p_org_id,v_employer,p_office_id)
      and q.effective_from<=p_on_date and p_on_date<q.effective_until order by q.revision desc limit 25) h;
  if v_base->>'status'='configured' then
    select d.office_label into v_office_label from private.attendance_v2_office_source_revisions r
      join private.attendance_v2_office_source_decisions d on d.decision_id=r.decision_id
      where r.revision=(v_base->>'selectionRevision')::bigint and (r.organization_id,r.employer_id,r.office_id)=(p_org_id,v_employer,p_office_id);
    if v_office_label is null then return '{"status":"held"}'::jsonb; end if;
    v_base:=v_base||pg_catalog.jsonb_build_object('officeLabel',v_office_label);
  end if;
  v_second:=private.resolve_attendance_v2_office_settings_authority(p_org_id,p_office_id,v_employer,
    (v_pin->>'bindingVersion')::bigint,(v_pin->>'grantVersion')::bigint,(v_pin->>'modeVersion')::bigint,'read-office-settings',p_on_date,p_on_date+1);
  if v_second is null or v_second is distinct from v_pin then return '{"status":"denied"}'::jsonb; end if;
  return v_base||pg_catalog.jsonb_build_object('organizationId',p_org_id,'officeId',p_office_id,'onDate',p_on_date,'history',v_history);
end
$$;

revoke all on function private.attendance_v2_office_source_scope(uuid,uuid,date,date),
  private.resolve_attendance_v2_office_source_selection(uuid,uuid,uuid,date,date,bigint),
  private.attendance_v2_office_source_accepts_change(private.attendance_v2_office_source_decisions,timestamptz),
  private.attendance_v2_office_source_independent_basis_at(private.attendance_v2_office_source_decisions,private.attendance_v2_privilege_events,timestamptz),
  private.record_attendance_v2_office_source_decision(uuid,uuid,uuid,bigint,bigint,bigint,bigint,uuid,uuid,timestamptz,timestamptz,text,text,date,date,bigint,bigint),
  private.withdraw_attendance_v2_office_source_decision(uuid,uuid,uuid),
  private.attendance_v2_office_source_decision_state(uuid,uuid) from public,anon,authenticated,service_role,mcp_import;
revoke all on function public.read_attendance_v2_office_source_selection(uuid,uuid,date),
  public.review_attendance_v2_office_source_selection(uuid,uuid),
  public.approve_attendance_v2_office_source_selection(uuid,uuid,uuid,text),
  public.apply_attendance_v2_office_source_selection(uuid,uuid,uuid,text) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_office_source_selection(uuid,uuid,date),
  public.review_attendance_v2_office_source_selection(uuid,uuid),
  public.approve_attendance_v2_office_source_selection(uuid,uuid,uuid,text),
  public.apply_attendance_v2_office_source_selection(uuid,uuid,uuid,text) to authenticated;
