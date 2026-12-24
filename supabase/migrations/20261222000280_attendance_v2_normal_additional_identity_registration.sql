-- #509 ordinary new staff registration after the initial setup window.
-- The 267 helper provides only a checked historical/current signer proof,
-- not a permission to issue any operation. Distinguish this new use by
-- proofKind; this is never accepted by the initial setup or revoke routes.
create function private.attendance_v2_additional_identity_current_signer(
  p_org uuid,p_employer uuid,p_at timestamptz,p_lock boolean
) returns jsonb language sql volatile security invoker set search_path='' as $$
  select case when proof->>'proofKind'='manual-initial-revoke-current-employer-signer-v1'
    then pg_catalog.jsonb_set(proof,'{proofKind}','"ordinary-new-identity-current-employer-signer-v1"'::jsonb,false)
    else null end
  from (select private.attendance_v2_manual_revoke_signer_proof(p_org,p_employer,p_at,p_lock) proof) q;
$$;

-- Each old source remains bound to its original proof and lifetime.
-- Only newly admitted ordinary registration sources get the new version.
create function private.attendance_v2_additional_identity_source_signer(
  s private.attendance_v2_additional_identity_sources,p_at timestamptz
) returns jsonb language sql volatile security invoker set search_path='' as $$
  select case
    when s.prior_person_id is null
      and s.authority_proof->>'proofKind'='ordinary-new-identity-current-employer-signer-v1'
      then private.attendance_v2_additional_identity_current_signer(s.organization_id,s.employer_id,p_at,false)
    when s.authority_proof->>'proofKind' is null
      then private.read_attendance_v2_identity_onboarding_issuer_at(s.organization_id,s.employer_id,p_at)
    else null
  end
$$;

revoke all on function private.attendance_v2_additional_identity_current_signer(uuid,uuid,timestamptz,boolean),
  private.attendance_v2_additional_identity_source_signer(private.attendance_v2_additional_identity_sources,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_additional_identity_current(
  p_org uuid,p_source uuid,p_stage text,p_case uuid default null,p_inflight bigint default null
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  s private.attendance_v2_additional_identity_sources%rowtype;
  d private.attendance_v2_identity_setup_issuers%rowtype;
  v private.attendance_v2_additional_identity_cases%rowtype;
  r private.attendance_v2_privilege_events%rowtype;
  b private.attendance_v2_privilege_bindings%rowtype;
  actors uuid[]; checker uuid; t timestamptz; today date; n integer;
  proof jsonb; legal jsonb; op jsonb; rev jsonb; signer_staff uuid; signer_assignment bigint;
begin
  if p_stage is null or p_stage not in ('custody','sign','review','apply')
    or pg_catalog.current_setting('transaction_isolation')<>'read committed'
    or (p_inflight is not null and (p_stage<>'apply' or p_case is null))
    or (p_stage<>'custody' and (auth.uid() is null or auth.role() is distinct from 'authenticated'
      or auth.jwt()->>'client_id' is not null)) then return null; end if;
  select * into s from private.attendance_v2_additional_identity_sources q
    where (q.organization_id,q.source_id)=(p_org,p_source);
  if not found then return null; end if;
  select * into d from private.attendance_v2_identity_setup_issuers q where q.designation_id=s.designation_id;
  if not found or (p_stage<>'custody' and auth.uid() is distinct from
    case p_stage when 'sign' then s.legal_actor_id when 'review' then d.reviewer_actor_id else d.operator_actor_id end)
  then return null; end if;
  if p_case is not null then
    select * into v from private.attendance_v2_additional_identity_cases q where (q.source_id,q.case_id)=(p_source,p_case);
    if not found then return null; end if;
  end if;
  perform 1 from private.attendance_v2_identity_employers x where x.employer_id=s.employer_id for no key update;
  if not found then return null; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(s.human_ref::text,21801));
  perform 1 from private.attendance_v2_office_controls x
    where (x.organization_id,x.mode,x.state_version)=(p_org,'formal',s.mode_version) for share;
  if not found or (p_stage<>'custody' and not private.attendance_v2_privilege_lock_session()) then return null; end if;
  perform 1 from public.organizations o where o.id=p_org and o.deleted_at is null for share;
  if not found then return null; end if;
  select q.checked_by_actor_id into checker from private.attendance_v2_identity_onboarding_sources q
    where (q.organization_id,q.source_id::text,q.source_version::text)
      =(p_org,s.authority_proof->>'sourceId',s.authority_proof->>'sourceVersion') for share;
  if checker is null or checker=s.target_actor_id then return null; end if;
  actors:=array[d.operator_actor_id,d.reviewer_actor_id,s.legal_actor_id,s.target_actor_id];
  if (select pg_catalog.count(distinct id) from pg_catalog.unnest(actors) id)<>4 then return null; end if;
  perform 1 from public.organization_members m where m.organization_id=p_org and m.user_id=any(actors)
    order by m.user_id for share;
  get diagnostics n=row_count;
  if n<>4 then return null; end if;
  -- Pin the current Web actor's explicitly selected workspace through the
  -- transaction, rather than trusting a stale selection from the frontend.
  perform 1 from public.profiles p where p.id=any(actors) and p.deleted_at is null
    and (p_stage='custody' or p.id<>auth.uid() or p.last_organization_id=p_org)
    order by p.id for share;
  get diagnostics n=row_count;
  if n<>4 then return null; end if;
  perform 1 from auth.users u where u.id=any(actors) or u.id=checker order by u.id for share;
  perform 1 from public.staffs st where st.organization_id=p_org and st.deleted_at is null and st.archived_at is null
    and ((st.id,st.user_id)=(s.legacy_staff_id,s.target_actor_id) or st.user_id=s.legal_actor_id
      or exists(select 1 from private.attendance_v2_identity_revisions a
        where (a.kind,a.organization_id,a.legacy_staff_id)=('assignment',p_org,st.id)
          and ((a.version,st.user_id)=(d.operator_assignment_version,d.operator_actor_id)
            or (a.version,st.user_id)=(d.reviewer_assignment_version,d.reviewer_actor_id))))
    order by st.id for no key update;
  get diagnostics n=row_count;
  if n<>4 then return null; end if;

  t:=pg_catalog.clock_timestamp(); today:=(t at time zone 'Asia/Tokyo')::date;
  if (p_stage<>'custody' and not private.attendance_v2_privilege_session_at(t))
    or (select pg_catalog.count(*) from auth.users u where u.id=any(actors)
       and u.deleted_at is null and (u.banned_until is null or u.banned_until<=t))<>4
    or t<s.recorded_at or t>=s.expires_at or today<>(s.recorded_at at time zone 'Asia/Tokyo')::date
    or today<d.valid_from or today>=d.valid_until or s.effective_from<today
    or exists(select 1 from private.attendance_v2_identity_setup_retractions x where x.designation_id=d.designation_id)
    or exists(select 1 from private.attendance_v2_additional_identity_source_withdrawals x where x.source_id=p_source)
    or (select pg_catalog.count(*) from private.attendance_v2_additional_identity_source_keys q
         where q.source_id=p_source and (q.evidence_id,q.purpose) in ((s.identity_evidence_id,'identity'),
           (s.employment_evidence_id,'employment'),(s.custody_basis_id,'custody')))<>3
    or not exists(select 1 from private.attendance_v2_identity_onboarding_issues x
      where (x.organization_id,x.employer_id,x.designation_id)=(p_org,s.employer_id,d.designation_id) and x.registered_at<=t)
    or not private.attendance_v2_additional_identity_target_at(s,t,p_inflight)
  then return null; end if;
  proof:=private.attendance_v2_additional_identity_source_signer(s,t);
  if proof is distinct from s.authority_proof or proof->>'employerSignerActorId' is distinct from s.legal_actor_id::text
    then return null; end if;
  select st.staff_id into signer_staff from private.attendance_v2_identity_staff st
    where (st.employer_id,st.person_id::text)=(s.employer_id,proof->>'employerSignerHumanIdentityId');
  if signer_staff is null then return null; end if;
  legal:=private.resolve_attendance_v2_identity_person_at(s.employer_id,signer_staff,s.legal_actor_id,t);
  signer_assignment:=private.attendance_v2_privilege_bootstrap_assignment(p_org,s.employer_id,signer_staff,s.legal_actor_id,t,false);
  op:=private.resolve_attendance_v2_identity_person_at(s.employer_id,d.operator_staff_id,d.operator_actor_id,t);
  rev:=private.resolve_attendance_v2_identity_person_at(s.employer_id,d.reviewer_staff_id,d.reviewer_actor_id,t);
  if signer_assignment is null or legal is null or op is null or rev is null
    or (legal->>'personId') is distinct from (proof->>'employerSignerHumanIdentityId')
    or legal->>'personId' in (op->>'personId',rev->>'personId',s.human_ref::text,s.prior_person_id::text)
    or op->>'personId' in (rev->>'personId',s.human_ref::text,s.prior_person_id::text)
    or rev->>'personId' in (s.human_ref::text,s.prior_person_id::text)
    or not private.attendance_v2_privilege_actor_is_current(s.employer_id,d.operator_staff_id,d.operator_actor_id,
      (op->>'personId')::uuid,d.operator_account_version,d.operator_authority_version,d.operator_incident_version,t)
    or not private.attendance_v2_privilege_actor_is_current(s.employer_id,d.reviewer_staff_id,d.reviewer_actor_id,
      (rev->>'personId')::uuid,d.reviewer_account_version,d.reviewer_authority_version,d.reviewer_incident_version,t)
    or not private.attendance_v2_identity_setup_active_assignment(s.employer_id,d.operator_staff_id,p_org,d.operator_assignment_version,t)
    or not private.attendance_v2_identity_setup_active_assignment(s.employer_id,d.reviewer_staff_id,p_org,d.reviewer_assignment_version,t)
  then return null; end if;
  if p_case is not null and (v.signer_staff_id,v.signer_account_version,v.signer_authority_version,v.signer_incident_version,v.signer_assignment_version)
    is distinct from (signer_staff,(legal->>'accountVersion')::bigint,(legal->>'actorAuthorityVersion')::bigint,
      (legal->>'incidentVersion')::bigint,signer_assignment) then return null; end if;
  r:=private.attendance_v2_additional_identity_responsible(p_org,s.employer_id,s.office_id,s.responsible_version,
    d.operator_actor_id,s.legal_actor_id,proof,t);
  if r.version is null or (p_case is not null and r.binding_version is distinct from v.office_binding_version)
    or not private.attendance_v2_privilege_actor_is_current(r.employer_id,r.holder_staff_id,r.holder_actor_id,
      r.holder_person_id,r.holder_account_version,r.holder_authority_version,r.holder_incident_version,t)
    or s.effective_from<r.scope_from or s.effective_until>least(r.scope_until,r.valid_until)
  then return null; end if;
  select * into b from private.attendance_v2_privilege_bindings q where q.version=r.binding_version;
  if not found or s.effective_from<b.valid_from or s.effective_until>b.valid_until
    or (select pg_catalog.count(*) from private.attendance_v2_identity_live_revisions(s.employer_id,null,t) e
      where e.kind='employer' and e.effective_from<=s.effective_from
        and (e.effective_until is null or s.effective_until<=e.effective_until))<>1
  then return null; end if;
  return pg_catalog.jsonb_build_object('officeBindingVersion',b.version,'legal',legal,'signerStaff',signer_staff,
    'signerAssignmentVersion',signer_assignment,'operatorActor',d.operator_actor_id,'reviewerActor',d.reviewer_actor_id);
end $$;

create or replace function private.register_attendance_v2_additional_identity_source(
  p_org uuid,p_employer uuid,p_office uuid,p_designation uuid,p_responsible bigint,p_mode bigint,
  p_legacy_staff uuid,p_target_actor uuid,p_human_ref uuid,p_identity_evidence uuid,p_employment_evidence uuid,
  p_custody_basis uuid,p_fingerprint text,p_from date,p_until date,p_expires timestamptz,
  p_prior_person uuid,p_prior_account bigint,p_prior_employment bigint,p_prior_assignment bigint
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare t timestamptz; proof jsonb; sid uuid; ver bigint;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' then return null; end if;
  perform 1 from private.attendance_v2_identity_employers x where x.employer_id=p_employer for no key update;
  if not found then return null; end if;
  t:=pg_catalog.clock_timestamp();
  if p_prior_person is null then
    -- New ordinary registration does not resurrect the initial setup:
    -- use the existing elected current independent signer, with new
    -- protected identity+employment+custody evidence and a fresh case.
    proof:=private.attendance_v2_additional_identity_current_signer(p_org,p_employer,t,true);
    t:=pg_catalog.clock_timestamp();
    if proof is null or proof is distinct from private.attendance_v2_additional_identity_current_signer(p_org,p_employer,t,false)
      or p_expires is null or not pg_catalog.isfinite(p_expires) or p_expires<=t
      or p_expires>least(t+interval '30 minutes',(((t at time zone 'Asia/Tokyo')::date+1)::timestamp at time zone 'Asia/Tokyo'))
      then return null; end if;
  else
    -- Preserve existing reuse/reconciliation exactly. It is not a new
    -- identity-grant or account rebind and is a separate acceptance path.
    proof:=private.read_attendance_v2_identity_onboarding_issuer_at(p_org,p_employer,t);
    if proof is null or p_expires is null or not pg_catalog.isfinite(p_expires)
      or p_expires>least(t+interval '30 minutes',(proof->>'sourceExpiresAt')::timestamptz) or p_expires<=t then return null; end if;
  end if;
  insert into private.attendance_v2_additional_identity_sources(organization_id,employer_id,office_id,designation_id,
    responsible_version,mode_version,legal_actor_id,target_actor_id,legacy_staff_id,human_ref,
    identity_evidence_id,employment_evidence_id,custody_basis_id,fingerprint,effective_from,effective_until,
    prior_person_id,prior_account_version,prior_employment_version,prior_assignment_version,authority_proof,recorded_by_role,recorded_at,expires_at)
  values(p_org,p_employer,p_office,p_designation,p_responsible,p_mode,(proof->>'employerSignerActorId')::uuid,
    p_target_actor,p_legacy_staff,p_human_ref,p_identity_evidence,p_employment_evidence,p_custody_basis,p_fingerprint,p_from,p_until,
    p_prior_person,p_prior_account,p_prior_employment,p_prior_assignment,proof,session_user,t,p_expires)
  returning source_id,source_version into sid,ver;
  insert into private.attendance_v2_additional_identity_source_keys(evidence_id,source_id,purpose)
    select k.evidence_id,sid,k.purpose from (values(p_identity_evidence,'identity'),(p_employment_evidence,'employment'),
      (p_custody_basis,'custody')) k(evidence_id,purpose) order by k.evidence_id;
  if private.attendance_v2_additional_identity_current(p_org,sid,'custody') is null then raise check_violation; end if;
  insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome,details)
    values(p_org,'attendance_v2.identity.additional.source.admit','attendance_v2_identity_setup',sid::text,sid::text,
      'success',pg_catalog.jsonb_build_object('maintenanceRole',session_user));
  if private.attendance_v2_additional_identity_current(p_org,sid,'custody') is null then raise check_violation; end if;
  return pg_catalog.jsonb_build_object('sourceId',sid,'sourceVersion',ver);
exception when integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

create or replace function public.apply_attendance_v2_identity_setup_decision(
  p_organization_id uuid,p_decision_id uuid,p_expected_mode_version bigint,p_reauth_token text
)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  review jsonb;
  d private.attendance_v2_identity_setup_decisions%rowtype;
  issuer private.attendance_v2_identity_setup_issuers%rowtype;
  old_account private.attendance_v2_identity_revisions%rowtype;
  issue_staff uuid;
  person uuid;
  employment uuid;
  account_version bigint;
  observed_at timestamptz;
  additional private.attendance_v2_additional_identity_sources%rowtype;
  employment_basis uuid;
  issued_at timestamptz;
begin
  if p_expected_mode_version is null or p_reauth_token is null or
    p_reauth_token !~ '^[A-Za-z0-9_-]{43}$' then return false; end if;
  review := private.attendance_v2_identity_setup_review(p_organization_id,p_decision_id);
  if review is null or (review->>'modeVersion')::bigint is distinct from p_expected_mode_version then return false; end if;
  select * into strict d from private.attendance_v2_identity_setup_decisions where decision_id=p_decision_id;
  select * into strict issuer from private.attendance_v2_identity_setup_issuers where designation_id=d.designation_id;
  select s.* into additional from private.attendance_v2_additional_identity_cases c
    join private.attendance_v2_additional_identity_sources s on s.source_id=c.source_id where c.case_id=p_decision_id;
  if found and (d.operation<>'register' or additional.prior_person_id is not null
    or private.attendance_v2_additional_identity_current(p_organization_id,additional.source_id,'apply',p_decision_id) is null)
  then return false; end if;
  observed_at := pg_catalog.clock_timestamp();
  -- The private shared step-up helper consumes only the exact decision proof.
  if not private.consume_attendance_v2_bound_reauth('attendance_v2_identity_setup_decision',
    p_organization_id,p_decision_id,p_expected_mode_version,null,p_reauth_token
  ) then return false; end if;
  issued_at := pg_catalog.clock_timestamp();
  if issued_at>=d.expires_at or (issued_at at time zone 'Asia/Tokyo')::date
      is distinct from (observed_at at time zone 'Asia/Tokyo')::date
    or not private.attendance_v2_privilege_session_at(issued_at)
    or private.attendance_v2_identity_setup_review(p_organization_id,p_decision_id) is null
  then
    -- Unlike a pre-dispatch refusal, a transaction reaching this step rolls
    -- the reserved one-shot proof back together with any provisional write.
    raise check_violation using message='identity setup unavailable';
  end if;
  if d.operation='register' then
    -- The protected 218 issuer supplies the verified stable person key.
    -- Every old #205 decision still uses the original key and evidence logic.
    person := coalesce(additional.human_ref,pg_catalog.gen_random_uuid());
    employment_basis := coalesce(additional.employment_evidence_id,d.identity_evidence_id);
    issue_staff := pg_catalog.gen_random_uuid();
    employment := pg_catalog.gen_random_uuid();
    insert into private.attendance_v2_identity_people(person_id,registered_at,approved_at,approved_by,approval_basis_id)
      values (person,d.recorded_at,d.approved_at,issuer.reviewer_actor_id,d.identity_evidence_id);
    insert into private.attendance_v2_identity_staff(staff_id,employer_id,person_id,registered_at,approved_at,approved_by,approval_basis_id)
      values (issue_staff,d.employer_id,person,d.recorded_at,d.approved_at,issuer.reviewer_actor_id,d.identity_evidence_id);
    insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,state,
      effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
      values ('staff',issue_staff,d.employer_id,issue_staff,'approved',d.effective_from,null,
              d.recorded_at,issued_at,issuer.reviewer_actor_id,d.identity_evidence_id),
             ('employment',employment,d.employer_id,issue_staff,'approved',d.effective_from,d.effective_until,
              d.recorded_at,issued_at,issuer.reviewer_actor_id,employment_basis);
    insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,organization_id,
      legacy_staff_id,employment_contract_id,state,effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id)
      values ('assignment',pg_catalog.gen_random_uuid(),d.employer_id,issue_staff,p_organization_id,
              d.legacy_staff_id,employment,'approved',d.effective_from,d.effective_until,
              d.recorded_at,issued_at,issuer.reviewer_actor_id,employment_basis);
  else
    issue_staff := d.staff_id;
    select * into strict old_account from private.attendance_v2_identity_revisions where version=d.expected_account_version;
    insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,
      effective_from,effective_until,registered_at,approved_at,approved_by,approval_basis_id,replaces_version)
      values ('account',old_account.entity_id,d.employer_id,issue_staff,old_account.actor_id,'revoked',
              old_account.effective_from,old_account.effective_until,issued_at,issued_at,issuer.reviewer_actor_id,
              d.identity_evidence_id,old_account.version);
  end if;
  insert into private.attendance_v2_identity_revisions(kind,entity_id,employer_id,staff_id,actor_id,state,
      effective_from,registered_at,approved_at,approved_by,approval_basis_id)
    values ('account',pg_catalog.gen_random_uuid(),d.employer_id,issue_staff,d.target_actor_id,'approved',
            d.effective_from,d.recorded_at,issued_at,issuer.reviewer_actor_id,d.identity_evidence_id)
    returning version into account_version;
  insert into private.attendance_v2_identity_setup_consumptions(decision_id,executed_by,executed_at,account_version)
    values(p_decision_id,auth.uid(),issued_at,account_version);
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,request_id,outcome,details)
    values(p_organization_id,auth.uid(),'attendance_v2.identity.'||d.operation,'attendance_v2_identity_setup',
      p_decision_id::text,auth.jwt()->>'session_id',p_decision_id::text,'success',
      pg_catalog.jsonb_build_object('accountVersion',account_version));
  if additional.source_id is not null then
    issued_at:=pg_catalog.clock_timestamp();
    if issued_at>=additional.expires_at or not private.attendance_v2_privilege_session_at(issued_at)
      or (issued_at at time zone 'Asia/Tokyo')::date is distinct from (observed_at at time zone 'Asia/Tokyo')::date
      or private.attendance_v2_additional_identity_source_signer(additional,issued_at)
        is distinct from additional.authority_proof
    then raise check_violation using message='identity setup unavailable'; end if;
  end if;
  return true;
end $$;
