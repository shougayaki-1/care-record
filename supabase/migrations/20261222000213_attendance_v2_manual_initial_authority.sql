-- Own initial submission is independent of viewing, correction, or approval.
alter table private.attendance_v2_privilege_decisions drop constraint attendance_v2_privilege_decisions_operation_check;
alter table private.attendance_v2_privilege_decisions add constraint attendance_v2_privilege_decisions_operation_check
  check (operation in ('read-office-settings','configure-office-settings','attendance-view-own','attendance-view-detail',
    'attendance-request-own-correction','attendance-submit-own-initial','attendance-approve','attendance-finalize','payroll-finalize',
    'payroll-simulate','payroll-view-simulation','payroll-export-formal','payroll-retrieve-output','recalculate'));

create or replace function private.attendance_v2_privilege_use_kind(p_operation text,p_relation text)
returns boolean language sql immutable security invoker set search_path='' as $$
  select coalesce(case p_operation
    when 'read-office-settings' then p_relation='office'
    when 'configure-office-settings' then p_relation='office'
    when 'attendance-view-own' then p_relation='own'
    when 'attendance-request-own-correction' then p_relation='own'
    when 'attendance-submit-own-initial' then p_relation='own'
    when 'attendance-view-detail' then p_relation='other'
    else p_operation in ('attendance-approve','attendance-finalize','payroll-finalize','payroll-simulate',
      'payroll-view-simulation','payroll-export-formal','payroll-retrieve-output','recalculate')
      and p_relation in ('own','other')
  end,false);
$$;

create table private.attendance_v2_manual_grant_cases (
  decision_id uuid primary key default pg_catalog.gen_random_uuid(),
  review_id uuid not null unique default pg_catalog.gen_random_uuid(),
  review_action_id uuid not null unique default pg_catalog.gen_random_uuid(),
  organization_id uuid not null,
  employer_id uuid not null,
  office_id uuid not null,
  office_binding_version bigint not null,
  worker_id uuid not null,
  legacy_staff_id uuid not null,
  target_actor_id uuid not null,
  responsible_version bigint not null,
  responsible_actor_id uuid not null,
  signer_actor_id uuid not null,
  signer_proof jsonb not null,
  target_pins jsonb not null,
  source_selection_pins jsonb,
  action_kind text not null check(action_kind in ('issue','revoke')),
  prior_grant_version bigint,
  scope_from date not null,
  scope_until date not null,
  mode_version bigint not null,
  office_label text not null check(char_length(office_label) between 1 and 120 and office_label=pg_catalog.btrim(office_label)),
  worker_label text not null check(char_length(worker_label) between 1 and 120 and worker_label=pg_catalog.btrim(worker_label)),
  source_evidence_id uuid not null unique,
  source_fingerprint text not null check(source_fingerprint ~ '^[a-f0-9]{64}$'),
  reason text not null check(char_length(reason) between 1 and 500 and reason=pg_catalog.btrim(reason)),
  recorded_at timestamptz not null,
  expires_at timestamptz not null,
  check(review_action_id<>decision_id and scope_from<scope_until and expires_at>recorded_at),
  check((action_kind='revoke')=(prior_grant_version is not null)),
  check(responsible_actor_id<>signer_actor_id and responsible_actor_id<>target_actor_id and signer_actor_id<>target_actor_id)
);
create table private.attendance_v2_manual_grant_reviews (
  decision_id uuid primary key references private.attendance_v2_manual_grant_cases(decision_id),
  signer_actor_id uuid not null,
  reviewed_at timestamptz not null
);
alter table private.attendance_v2_manual_grant_cases enable row level security;
alter table private.attendance_v2_manual_grant_cases force row level security;
alter table private.attendance_v2_manual_grant_reviews enable row level security;
alter table private.attendance_v2_manual_grant_reviews force row level security;
revoke all on table private.attendance_v2_manual_grant_cases,private.attendance_v2_manual_grant_reviews
  from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_manual_grant_cases_immutable before update or delete or truncate
  on private.attendance_v2_manual_grant_cases for each statement execute function private.attendance_v2_privilege_immutable();
create trigger attendance_v2_manual_grant_reviews_immutable before update or delete or truncate
  on private.attendance_v2_manual_grant_reviews for each statement execute function private.attendance_v2_privilege_immutable();

-- This companion lookup can also find the exact old active lineage when it
-- has expired. Revocation must not reactivate or edit any earlier version.
create function private.attendance_v2_manual_initial_grant_head(p_version bigint)
returns private.attendance_v2_privilege_events language sql stable security invoker set search_path='' as $$
  select e.* from private.attendance_v2_privilege_events e
    where e.version=p_version and e.kind='grant' and e.active and e.operation='attendance-submit-own-initial' and e.relation='own'
      and not exists(select 1 from private.attendance_v2_privilege_events later where later.replaces_version=e.version);
$$;

create function private.attendance_v2_manual_initial_signer_proof(p_org uuid,p_employer uuid,p_at timestamptz)
returns jsonb language sql volatile security invoker set search_path='' as $$
  with origin as materialized (
    select private.read_attendance_v2_identity_onboarding_issuer_at(p_org,p_employer,p_at) proof
  ), candidates as materialized (
    select origin.proof,g.staff_id,private.resolve_attendance_v2_identity_person_at(
      p_employer,g.staff_id,(origin.proof->>'employerSignerActorId')::uuid,p_at) person
    from origin cross join private.attendance_v2_identity_staff g
    where origin.proof is not null and (g.employer_id,g.person_id)=(p_employer,(origin.proof->>'employerSignerHumanIdentityId')::uuid)
  )
  select c.proof||pg_catalog.jsonb_build_object('staffId',c.staff_id,
    'accountVersion',c.person->'accountVersion','authorityVersion',c.person->'actorAuthorityVersion','incidentVersion',c.person->'incidentVersion')
  from candidates c join auth.users u on u.id=(c.proof->>'employerSignerActorId')::uuid
    and u.deleted_at is null and (u.banned_until is null or u.banned_until<=p_at)
  where c.person is not null and (select pg_catalog.count(*) from candidates)=1;
$$;

-- Protected intake: the operator inspects independent employer evidence
-- committing the actual worker-office assignment and requested scope. No
-- public caller can invent this document using an input string or an ID.
-- The legal signer independently confirms this exact decision using Web below.
create function private.record_attendance_v2_manual_grant_case(
  p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_legacy_staff uuid,p_target_actor uuid,
  p_responsible_version bigint,p_action text,p_previous bigint,p_from date,p_until date,
  p_office_label text,p_source_evidence uuid,p_document_fingerprint text,p_reason text,p_expires_at timestamptz
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare
  t timestamptz; day date; mode_pin bigint; office jsonb; legal jsonb; selection_pins jsonb; target_pins jsonb:='{}'::jsonb;
  responsible private.attendance_v2_privilege_events%rowtype;
  prior private.attendance_v2_privilege_events%rowtype;
  target record; output_id uuid; worker_label text;
begin
  if p_action is null or p_action not in ('issue','revoke') or (p_action='revoke') is distinct from (p_previous is not null)
    or p_from is null or p_until is null or not pg_catalog.isfinite(p_from) or not pg_catalog.isfinite(p_until) or p_from>=p_until
    or p_source_evidence is null or p_document_fingerprint is null or p_document_fingerprint !~ '^[a-f0-9]{64}$'
    or p_reason is null or p_reason<>pg_catalog.btrim(p_reason) or char_length(p_reason) not between 1 and 500
    or p_office_label is null or p_office_label<>pg_catalog.btrim(p_office_label) or char_length(p_office_label) not between 1 and 120
    or p_office_label ~ '[[:cntrl:]]' or pg_catalog.current_setting('transaction_isolation')<>'read committed'
  then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for no key update;
  if not found then return null; end if;
  select c.state_version into mode_pin from private.attendance_v2_office_controls c
    where c.organization_id=p_org and (p_action='revoke' or c.mode='formal') for share;
  if mode_pin is null then return null; end if;
  t:=pg_catalog.clock_timestamp();
  day:=(t at time zone 'Asia/Tokyo')::date;
  if p_expires_at is null or not pg_catalog.isfinite(p_expires_at) or p_expires_at<=t or p_expires_at>t+interval '15 minutes'
    or (p_action='issue' and p_from<day) then return null; end if;
  responsible:=private.attendance_v2_privilege_current_event(p_responsible_version,t);
  legal:=private.attendance_v2_manual_initial_signer_proof(p_org,p_employer,t);
  if legal is null or responsible.kind is distinct from 'responsible'
    or (responsible.organization_id,responsible.employer_id) is distinct from (p_org,p_employer)
    or not exists(select 1 from auth.users u join public.organization_members m on m.user_id=u.id
      join public.organizations o on o.id=m.organization_id
      where (u.id,o.id)=(responsible.holder_actor_id,p_org) and o.deleted_at is null
        and u.deleted_at is null and (u.banned_until is null or u.banned_until<=t))
    or p_from<responsible.scope_from or p_until>responsible.scope_until
    or not exists(select 1 from private.attendance_v2_privilege_bindings b where b.version=responsible.binding_version
      and (b.organization_id,b.employer_id,b.office_id,b.binding_kind)=(p_org,p_employer,p_office,'office-settings')
      and private.attendance_v2_privilege_binding_is_current(b.version,t))
    or not private.attendance_v2_privilege_actor_is_current(p_employer,responsible.holder_staff_id,responsible.holder_actor_id,
      responsible.holder_person_id,responsible.holder_account_version,responsible.holder_authority_version,responsible.holder_incident_version,t)
    or (legal->>'employerSignerHumanIdentityId')::uuid=responsible.holder_person_id then return null; end if;
  if p_action='issue' then
    office:=private.attendance_v2_office_source_scope(p_org,p_employer,day,p_until);
    if office is null or office->>'officeId' is distinct from p_office::text or p_until>responsible.valid_until then return null; end if;
    selection_pins:=private.resolve_attendance_v2_office_source_selection(p_org,p_employer,p_office,p_from,p_until,mode_pin);
    if selection_pins->>'sourceSelection' is distinct from 'manual' then return null; end if;
    select * into target from private.attendance_v2_actual_source_person_day(p_org,p_legacy_staff,p_target_actor,day,t);
    if not found or (target.employer_id,target.worker_id) is distinct from (p_employer,p_worker) then return null; end if;
    target_pins:=target.version_pins;
    select pg_catalog.btrim(s.name) into worker_label from public.staffs s
      where (s.id,s.organization_id,s.user_id)=(p_legacy_staff,p_org,p_target_actor)
      and s.deleted_at is null and s.archived_at is null;
  else
    prior:=private.attendance_v2_manual_initial_grant_head(p_previous);
    if prior.version is null or (prior.organization_id,prior.employer_id,prior.holder_staff_id,prior.holder_actor_id,prior.scope_from,prior.scope_until)
      is distinct from (p_org,p_employer,p_worker,p_target_actor,p_from,p_until) then return null; end if;
    select pg_catalog.jsonb_build_object('officeId',b.office_id,'bindingVersion',b.version) into office
      from private.attendance_v2_privilege_bindings b
      join private.attendance_v2_identity_revisions a on a.version=b.assignment_version
      where b.version=prior.binding_version and b.office_id=p_office and a.legacy_staff_id=p_legacy_staff;
    if not found then return null; end if;
    select issued.worker_label into worker_label from private.attendance_v2_manual_grant_cases issued
      where issued.decision_id=prior.decision_id and issued.action_kind='issue';
  end if;
  if worker_label is null or char_length(worker_label) not between 1 and 120 or worker_label ~ '[[:cntrl:]]'
    or not exists (select 1 from private.attendance_v2_identity_staff worker where
    (worker.employer_id,worker.staff_id)=(p_employer,p_worker) and worker.person_id<>responsible.holder_person_id
    and worker.person_id is distinct from (legal->>'employerSignerHumanIdentityId')::uuid) then return null; end if;
  insert into private.attendance_v2_manual_grant_cases(organization_id,employer_id,office_id,office_binding_version,
    worker_id,legacy_staff_id,target_actor_id,responsible_version,responsible_actor_id,signer_actor_id,signer_proof,target_pins,source_selection_pins,
    action_kind,prior_grant_version,scope_from,scope_until,mode_version,office_label,worker_label,source_evidence_id,source_fingerprint,reason,recorded_at,expires_at)
  values(p_org,p_employer,p_office,(office->>'bindingVersion')::bigint,p_worker,p_legacy_staff,p_target_actor,p_responsible_version,
    responsible.holder_actor_id,(legal->>'employerSignerActorId')::uuid,legal,
    target_pins,selection_pins,
    p_action,p_previous,p_from,p_until,mode_pin,p_office_label,worker_label,p_source_evidence,p_document_fingerprint,p_reason,t,p_expires_at)
  returning decision_id into output_id;
  return output_id;
exception when unique_violation or check_violation then return null;
end;
$$;

-- Acquire the locks in the same order as #201 and #211; the writer checks in
-- its mutation transaction again. Read and apply share one admission gate.
create function private.attendance_v2_manual_grant_stage(p_org uuid,p_case uuid,p_writer boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  c private.attendance_v2_manual_grant_cases%rowtype;
  d private.attendance_v2_privilege_events%rowtype;
  t timestamptz; day date; pins record; source_reviewer uuid;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or pg_catalog.current_setting('transaction_isolation')<>'read committed' then return '{"status":"denied"}'::jsonb; end if;
  select * into c from private.attendance_v2_manual_grant_cases q where q.decision_id=p_case and q.organization_id=p_org
    and auth.uid() in (q.responsible_actor_id,q.signer_actor_id);
  if not found then return '{"status":"denied"}'::jsonb; end if;
  if p_writer then
    perform 1 from private.attendance_v2_identity_employers where employer_id=c.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers where employer_id=c.employer_id for share;
  end if;
  if not found then return '{"status":"denied"}'::jsonb; end if;
  perform 1 from private.attendance_v2_office_controls m where m.organization_id=p_org and m.state_version=c.mode_version
    and (c.action_kind='revoke' or m.mode='formal') for share;
  if not found or not private.attendance_v2_privilege_lock_session() then return '{"status":"denied"}'::jsonb; end if;
  select origin.checked_by_actor_id into source_reviewer from private.attendance_v2_identity_onboarding_sources origin
    where origin.source_id=(c.signer_proof->>'sourceId')::uuid
      and origin.source_version=(c.signer_proof->>'sourceVersion')::bigint for share;
  if source_reviewer is null then return '{"status":"denied"}'::jsonb; end if;
  -- The signer is proved by the independent employer evidence and canonical
  -- person, not a V1 membership or role. The issuer still needs a live seat
  -- in this workspace. Do not lock or require a live worker when revoking.
  perform 1 from auth.users u
    where u.id in (c.responsible_actor_id,c.signer_actor_id,source_reviewer) order by u.id for share;
  perform 1 from public.organization_members m join public.organizations o on o.id=m.organization_id
    where (m.organization_id,m.user_id)=(p_org,c.responsible_actor_id) and o.deleted_at is null for share of o,m;
  if not found then return '{"status":"denied"}'::jsonb; end if;
  t:=pg_catalog.clock_timestamp();
  day:=(t at time zone 'Asia/Tokyo')::date;
  d:=private.attendance_v2_privilege_current_event(c.responsible_version,t);
  if d.kind is distinct from 'responsible' or d.holder_actor_id is distinct from c.responsible_actor_id
    or not exists(select 1 from auth.users u where u.id=c.responsible_actor_id and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=t))
    or c.scope_from<d.scope_from or c.scope_until>d.scope_until
    or not exists(select 1 from private.attendance_v2_privilege_bindings b where b.version=d.binding_version
      and (b.organization_id,b.employer_id,b.office_id,b.binding_kind)=(p_org,c.employer_id,c.office_id,'office-settings')
      and private.attendance_v2_privilege_binding_is_current(b.version,t))
    or not private.attendance_v2_privilege_actor_is_current(c.employer_id,d.holder_staff_id,d.holder_actor_id,d.holder_person_id,
      d.holder_account_version,d.holder_authority_version,d.holder_incident_version,t)
    or private.attendance_v2_manual_initial_signer_proof(p_org,c.employer_id,t) is distinct from c.signer_proof
    or not private.attendance_v2_privilege_session_at(t) then return '{"status":"denied"}'::jsonb; end if;
  if exists(select 1 from private.attendance_v2_privilege_events e where e.decision_id=c.decision_id) then
    return '{"status":"applied"}'::jsonb; end if;
  if c.expires_at<=t or (c.recorded_at at time zone 'Asia/Tokyo')::date<>day then return '{"status":"held"}'::jsonb; end if;
  if c.action_kind='issue' then
    select * into pins from private.attendance_v2_actual_source_person_day(p_org,c.legacy_staff_id,c.target_actor_id,day,t);
    if not found or (pins.employer_id,pins.worker_id,pins.version_pins) is distinct from (c.employer_id,c.worker_id,c.target_pins)
      or (private.attendance_v2_office_source_scope(p_org,c.employer_id,day,c.scope_until)->>'bindingVersion')::bigint
        is distinct from c.office_binding_version
      or private.resolve_attendance_v2_office_source_selection(p_org,c.employer_id,c.office_id,c.scope_from,c.scope_until,c.mode_version)
        is distinct from c.source_selection_pins
      or exists (select 1 from private.attendance_v2_privilege_events e join private.attendance_v2_privilege_bindings b on b.version=e.binding_version
        where (e.organization_id,e.employer_id,e.holder_staff_id,e.operation,e.relation,b.office_id)=
          (p_org,c.employer_id,c.worker_id,'attendance-submit-own-initial','own',c.office_id)
          and e.kind='grant' and e.active and e.scope_from<c.scope_until and c.scope_from<e.scope_until
          and not exists(select 1 from private.attendance_v2_privilege_events n where n.replaces_version=e.version))
    then return '{"status":"held"}'::jsonb; end if;
  elsif (private.attendance_v2_manual_initial_grant_head(c.prior_grant_version)).version is null then
    return '{"status":"held"}'::jsonb;
  end if;
  if auth.uid()=c.signer_actor_id and exists(select 1 from private.attendance_v2_manual_grant_reviews r where r.decision_id=p_case) then
    return '{"status":"confirmed"}'::jsonb; end if;
  if auth.uid()=c.responsible_actor_id and not exists(
    select 1 from private.attendance_v2_manual_grant_reviews r where r.decision_id=p_case and r.signer_actor_id=c.signer_actor_id) then
    return '{"status":"held"}'::jsonb; end if;
  return pg_catalog.jsonb_build_object('status','ready','stage',case when auth.uid()=c.signer_actor_id then 'review' else 'apply' end,
    'decisionId',c.decision_id,'reviewId',c.review_id,'reauthDecisionId',
      case when auth.uid()=c.signer_actor_id then c.review_action_id else c.decision_id end,
    'operation',c.action_kind,'officeLabel',c.office_label,'workerLabel',c.worker_label,
    'scopeFrom',c.scope_from,'scopeUntil',c.scope_until,'expiresAt',c.expires_at,'canReauthenticateWithPassword',public.current_user_has_password());
end;
$$;

create function public.read_attendance_v2_manual_grant_decision(p_organization_id uuid,p_decision_id uuid)
returns jsonb language sql volatile security definer set search_path='' as $$
  select private.attendance_v2_manual_grant_stage(p_organization_id,p_decision_id,false);
$$;

create function public.confirm_attendance_v2_manual_grant_review(
  p_organization_id uuid,p_decision_id uuid,p_review_id uuid,p_reauth_token text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare stage jsonb;
begin
  stage:=private.attendance_v2_manual_grant_stage(p_organization_id,p_decision_id,true);
  if stage->>'status' is distinct from 'ready' then return stage; end if;
  if stage->>'stage' is distinct from 'review' or stage->>'reviewId' is distinct from p_review_id::text
    or not coalesce((stage->>'canReauthenticateWithPassword')::boolean,false)
    or not private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_organization_id,
      (stage->>'reauthDecisionId')::uuid,null,p_review_id,p_reauth_token)
  then return '{"status":"held"}'::jsonb; end if;
  if private.attendance_v2_manual_grant_stage(p_organization_id,p_decision_id,true) is distinct from stage then raise check_violation; end if;
  insert into private.attendance_v2_manual_grant_reviews(decision_id,signer_actor_id,reviewed_at)
    values(p_decision_id,auth.uid(),pg_catalog.clock_timestamp());
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome)
  values(p_organization_id,auth.uid(),'attendance_v2.manual_initial.grant-review','attendance_v2_privilege',
    p_decision_id::text,auth.jwt()->>'session_id',p_review_id::text,'success');
  if private.attendance_v2_manual_grant_stage(p_organization_id,p_decision_id,true)->>'status' is distinct from 'confirmed'
    then raise check_violation; end if;
  return '{"status":"confirmed"}'::jsonb;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end;
$$;

create function public.apply_attendance_v2_manual_grant_decision(
  p_organization_id uuid,p_decision_id uuid,p_review_id uuid,p_reauth_token text
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare stage jsonb; t timestamptz; day date; binding_pin bigint; record_key uuid; person uuid;
  c private.attendance_v2_manual_grant_cases%rowtype;
  d private.attendance_v2_privilege_events%rowtype;
  old private.attendance_v2_privilege_events%rowtype;
  issued private.attendance_v2_privilege_decisions%rowtype;
begin
  stage:=private.attendance_v2_manual_grant_stage(p_organization_id,p_decision_id,true);
  if stage->>'status' is distinct from 'ready' then return stage; end if;
  if stage->>'stage' is distinct from 'apply' or stage->>'reviewId' is distinct from p_review_id::text
    or not coalesce((stage->>'canReauthenticateWithPassword')::boolean,false)
    or not private.consume_attendance_v2_bound_reauth('attendance_v2_privilege_decision',p_organization_id,
      p_decision_id,null,p_review_id,p_reauth_token)
  then return '{"status":"held"}'::jsonb; end if;
  if private.attendance_v2_manual_grant_stage(p_organization_id,p_decision_id,true) is distinct from stage then raise check_violation; end if;
  select * into strict c from private.attendance_v2_manual_grant_cases q where q.decision_id=p_decision_id;
  perform 1 from private.attendance_v2_identity_onboarding_sources origin
    where origin.source_id=(c.signer_proof->>'sourceId')::uuid
      and origin.source_version=(c.signer_proof->>'sourceVersion')::bigint for share;
  if not found then raise check_violation; end if;
  t:=pg_catalog.clock_timestamp();
  day:=(t at time zone 'Asia/Tokyo')::date;
  d:=private.attendance_v2_privilege_current_event(c.responsible_version,t);
  select w.person_id into strict person from private.attendance_v2_identity_staff w where
    (w.employer_id,w.staff_id)=(c.employer_id,c.worker_id);
  if c.action_kind='issue' then
    record_key:=pg_catalog.gen_random_uuid();
    insert into private.attendance_v2_privilege_bindings(binding_id,organization_id,employer_id,office_id,binding_kind,staff_id,
      assignment_version,employment_version,scope_basis_id,valid_from,valid_until,active)
    values(pg_catalog.gen_random_uuid(),c.organization_id,c.employer_id,c.office_id,'worker',c.worker_id,
      (c.target_pins->>'assignment')::bigint,(c.target_pins->>'employment')::bigint,c.source_evidence_id,day,c.scope_until,true)
    returning version into binding_pin;
  else
    old:=private.attendance_v2_manual_initial_grant_head(c.prior_grant_version);
    if old.version is null then raise check_violation; end if;
    record_key:=old.record_id; binding_pin:=old.binding_version;
  end if;
  insert into private.attendance_v2_privilege_decisions(decision_id,organization_id,employer_id,action,actor_id,actor_staff_id,actor_person_id,
    actor_account_version,actor_authority_version,actor_incident_version,binding_version,target_record_id,target_actor_id,target_staff_id,
    target_person_id,target_account_version,target_authority_version,target_incident_version,subject_person_id,operation,relation,
    independent_source_id,authorization_date,recorded_at,available_at,expires_at,reason)
  values(c.decision_id,c.organization_id,c.employer_id,case when c.action_kind='issue' then 'issue' else 'revoke-grant' end,
    d.holder_actor_id,d.holder_staff_id,d.holder_person_id,d.holder_account_version,d.holder_authority_version,d.holder_incident_version,
    binding_pin,record_key,c.target_actor_id,c.worker_id,person,
    coalesce(old.holder_account_version,(c.target_pins->>'account')::bigint),
    coalesce(old.holder_authority_version,(c.target_pins->>'authority')::bigint),
    case when c.action_kind='issue' then (c.target_pins->>'incident')::bigint else old.holder_incident_version end,
    person,'attendance-submit-own-initial','own',c.source_evidence_id,day,c.recorded_at,c.recorded_at,c.expires_at,c.reason)
  returning * into issued;
  insert into private.attendance_v2_privilege_events(record_id,organization_id,employer_id,kind,active,decision_id,holder_actor_id,
    holder_person_id,holder_staff_id,holder_account_version,holder_authority_version,holder_incident_version,subject_person_id,operation,relation,
    binding_version,scope_from,scope_until,valid_from,valid_until,issued_by_person_id,basis_version,replaces_version,mode_version,recorded_at)
  values(record_key,c.organization_id,c.employer_id,'grant',c.action_kind='issue',c.decision_id,c.target_actor_id,person,c.worker_id,
    issued.target_account_version,issued.target_authority_version,issued.target_incident_version,person,issued.operation,issued.relation,
    binding_pin,c.scope_from,c.scope_until,coalesce(old.valid_from,day),coalesce(old.valid_until,c.scope_until),d.holder_person_id,
    coalesce(old.basis_version,c.responsible_version),old.version,c.mode_version,t);
  if private.attendance_v2_manual_grant_stage(p_organization_id,p_decision_id,true)->>'status' is distinct from 'applied'
    then raise check_violation; end if;
  return '{"status":"applied"}'::jsonb;
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end;
$$;

revoke all on function private.attendance_v2_manual_initial_grant_head(bigint),
  private.attendance_v2_manual_initial_signer_proof(uuid,uuid,timestamptz),
  private.record_attendance_v2_manual_grant_case(uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,bigint,date,date,text,uuid,text,text,timestamptz),
  private.attendance_v2_manual_grant_stage(uuid,uuid,boolean),public.read_attendance_v2_manual_grant_decision(uuid,uuid),
  public.confirm_attendance_v2_manual_grant_review(uuid,uuid,uuid,text),public.apply_attendance_v2_manual_grant_decision(uuid,uuid,uuid,text)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_manual_grant_decision(uuid,uuid),
  public.confirm_attendance_v2_manual_grant_review(uuid,uuid,uuid,text),public.apply_attendance_v2_manual_grant_decision(uuid,uuid,uuid,text)
  to authenticated;
