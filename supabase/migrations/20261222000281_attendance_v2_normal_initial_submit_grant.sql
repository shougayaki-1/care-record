-- #510: a *newly* admitted ordinary grant for initial manual submission.
-- A durable current signer proof is an input to an independently authorized
-- action, not the action itself. No old initial source/case changes and no
-- transfer of use or revocation authority to grant issuance.
create function private.attendance_v2_manual_issue_current_signer(
  p_org uuid,p_employer uuid,p_at timestamptz,p_lock boolean
) returns jsonb language sql volatile security invoker set search_path='' as $$
  select case when proof->>'proofKind'='manual-initial-revoke-current-employer-signer-v1'
    then pg_catalog.jsonb_set(proof,'{proofKind}','"manual-initial-issue-current-employer-signer-v1"'::jsonb,false)
    else null end
  from (select private.attendance_v2_manual_revoke_signer_proof(p_org,p_employer,p_at,p_lock) proof) q;
$$;
revoke all on function private.attendance_v2_manual_issue_current_signer(uuid,uuid,timestamptz,boolean)
  from public,anon,authenticated,service_role,mcp_import;

create or replace function private.record_attendance_v2_manual_grant_case(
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
  if p_action='revoke' then
    legal:=private.attendance_v2_manual_revoke_signer_proof(p_org,p_employer,t,true);
  else
    -- Formal-mode only (p_action issue is already gated above), exact
    -- current signer plus new protected employment/worker/scope evidence.
    legal:=private.attendance_v2_manual_issue_current_signer(p_org,p_employer,t,true);
  end if;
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
  -- Tighten admission for both new scoped actions after the intake locks.
  -- The issue branch above still requires the active selected manual source
  -- and the worker's actual assignment; this is not a V1 role fallback.
  t:=pg_catalog.clock_timestamp();
  if legal is distinct from (case p_action when 'revoke'
       then private.attendance_v2_manual_revoke_signer_proof(p_org,p_employer,t,false)
       else private.attendance_v2_manual_issue_current_signer(p_org,p_employer,t,false) end)
      or (private.attendance_v2_office_grant_issuer(p_org,p_office,responsible.holder_actor_id,t)).version
        is distinct from p_responsible_version
      or private.attendance_v2_ordinary_office_label(p_org,p_employer,p_office,p_responsible_version)
        is distinct from p_office_label
      or p_expires_at<=t or (p_expires_at at time zone 'Asia/Tokyo')::date<>(t at time zone 'Asia/Tokyo')::date
      or day<>(t at time zone 'Asia/Tokyo')::date then return null; end if;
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

create or replace function private.attendance_v2_manual_grant_stage(p_org uuid,p_case uuid,p_writer boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  c private.attendance_v2_manual_grant_cases%rowtype;
  d private.attendance_v2_privilege_events%rowtype;
  t timestamptz; day date; pins record; source_reviewer uuid; current_signer jsonb; current_revoke boolean; current_issue boolean;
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
  -- New grants and revocations carry separate proof versions. Legacy
  -- prepared cases retain their original #207 proof and the old expiry.
  current_revoke:=c.action_kind='revoke' and
    coalesce(c.signer_proof->>'proofKind'='manual-initial-revoke-current-employer-signer-v1',false);
  current_issue:=c.action_kind='issue' and
    coalesce(c.signer_proof->>'proofKind'='manual-initial-issue-current-employer-signer-v1',false);
  if current_revoke or current_issue then
    current_signer:=case when current_revoke then private.attendance_v2_manual_revoke_signer_proof(p_org,c.employer_id,pg_catalog.clock_timestamp(),true)
      else private.attendance_v2_manual_issue_current_signer(p_org,c.employer_id,pg_catalog.clock_timestamp(),true) end;
    if current_signer is distinct from c.signer_proof then return '{"status":"denied"}'::jsonb; end if;
  end if;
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
    or ((current_revoke or current_issue) and (
      (case when current_revoke then private.attendance_v2_manual_revoke_signer_proof(p_org,c.employer_id,t,false)
        else private.attendance_v2_manual_issue_current_signer(p_org,c.employer_id,t,false) end) is distinct from c.signer_proof
      or (private.attendance_v2_office_grant_issuer(p_org,c.office_id,c.responsible_actor_id,t)).version
        is distinct from c.responsible_version
      or private.attendance_v2_ordinary_office_label(p_org,c.employer_id,c.office_id,c.responsible_version)
        is distinct from c.office_label))
    or (not current_revoke and not current_issue and private.attendance_v2_manual_initial_signer_proof(p_org,c.employer_id,t) is distinct from c.signer_proof)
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
