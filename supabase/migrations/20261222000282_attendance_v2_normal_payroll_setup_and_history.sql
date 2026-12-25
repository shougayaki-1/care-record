-- #510/#284: ordinary payroll verification setup after initial onboarding.
-- This is a separately named proof of the current legal signer. It conveys
-- no payroll calculation, payment, read, export, or grant by itself.
create function private.attendance_v2_payroll_setup_current_signer(
  p_org uuid,p_employer uuid,p_at timestamptz,p_lock boolean
) returns jsonb language sql volatile security invoker set search_path='' as $$
  select case when proof->>'proofKind'='manual-initial-revoke-current-employer-signer-v1'
    then pg_catalog.jsonb_set(proof,'{proofKind}','"ordinary-payroll-setup-current-employer-signer-v1"'::jsonb,false)
    else null end
  from (select private.attendance_v2_manual_revoke_signer_proof(p_org,p_employer,p_at,p_lock) proof) q;
$$;
revoke all on function private.attendance_v2_payroll_setup_current_signer(uuid,uuid,timestamptz,boolean)
  from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_payroll_setup_parties(
  d private.attendance_v2_ordinary_payroll_setup_cases,p_at timestamptz,p_pending boolean
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare t record; g jsonb; a jsonb; op jsonb; independent jsonb; subject jsonb; origin jsonb;
  responsible private.attendance_v2_privilege_events%rowtype; placed uuid; contract uuid; rule text; people jsonb:='[]'::jsonb;
  today date; n integer;
begin
  today:=(p_at at time zone 'Asia/Tokyo')::date;
  if d.scope_from is null or d.scope_from<>((d.recorded_at at time zone 'Asia/Tokyo')::date)
    or d.scope_from>=d.scope_until or d.scope_until>=d.grant_valid_until or d.grant_valid_until>d.contract_valid_until
    or pg_catalog.jsonb_typeof(d.explicit_grants) is distinct from 'array'
    or pg_catalog.jsonb_array_length(d.explicit_grants) not between 1 and 16 then return null; end if;
  responsible:=private.attendance_v2_privilege_current_event(d.responsible_version,p_at);
  if responsible.kind is distinct from 'responsible' or (responsible.organization_id,responsible.employer_id,d.operator_id)
    is distinct from (d.organization_id,d.employer_id,responsible.holder_actor_id)
    or responsible.scope_from>d.scope_from or responsible.scope_until<d.scope_until
    or responsible.valid_until<d.grant_valid_until
    or not exists(select 1 from private.attendance_v2_privilege_bindings b where b.version=responsible.binding_version
      and (b.organization_id,b.employer_id,b.office_id,b.binding_kind)=(d.organization_id,d.employer_id,d.office_id,'office-settings')
      and private.attendance_v2_privilege_binding_is_current(b.version,p_at)) then return null; end if;
  op:=private.attendance_v2_payroll_setup_human(d.organization_id,d.employer_id,d.operator_id,p_at);
  if d.participants is null or d.participants->'legal'->>'proofKind'='ordinary-payroll-setup-current-employer-signer-v1' then
    origin:=private.attendance_v2_payroll_setup_current_signer(d.organization_id,d.employer_id,p_at,d.participants is null);
    if origin is null
      or origin is distinct from private.attendance_v2_payroll_setup_current_signer(d.organization_id,d.employer_id,
        case when d.participants is null then pg_catalog.clock_timestamp() else p_at end,false)
      or (private.attendance_v2_office_grant_issuer(d.organization_id,d.office_id,d.operator_id,p_at)).version
        is distinct from d.responsible_version
      or private.attendance_v2_ordinary_office_label(d.organization_id,d.employer_id,d.office_id,d.responsible_version)
        is distinct from d.office_label
      then return null; end if;
  else
    -- Pending or already prepared legacy packets retain their original
    -- short-lived initial evidence. Only the terminal read below differs.
    origin:=private.attendance_v2_manual_initial_signer_proof(d.organization_id,d.employer_id,p_at);
  end if;
  independent:=private.attendance_v2_payroll_setup_human(d.organization_id,d.employer_id,d.reviewer_id,p_at);
  if op is null or origin is null or independent is null
    or (op->>'personId')::uuid is distinct from responsible.holder_person_id
    or not private.attendance_v2_privilege_actor_is_current(d.employer_id,responsible.holder_staff_id,d.operator_id,
      responsible.holder_person_id,responsible.holder_account_version,responsible.holder_authority_version,responsible.holder_incident_version,p_at)
    or (origin->>'employerSignerActorId')::uuid is distinct from d.reviewer_id
    or origin->>'employerSignerHumanIdentityId' is distinct from independent->>'personId'
    or independent->>'personId'=op->>'personId' then return null; end if;

  select count(*)::integer,(array_agg(v.actor_id))[1] into n,placed
    from private.attendance_v2_identity_live_revisions(d.employer_id,d.staff_id,p_at) v where v.kind='account'
      and v.effective_from<=today and (v.effective_until is null or v.effective_until>today);
  if n<>1 or placed is null then return null; end if;
  subject:=private.attendance_v2_payroll_setup_human(d.organization_id,d.employer_id,placed,p_at);
  if (subject->>'staffId')::uuid is distinct from d.staff_id or (subject->>'assignmentVersion')::bigint is distinct from d.assignment_version
    or subject->>'personId' in (op->>'personId',independent->>'personId') then return null; end if;
  select e.entity_id into contract
    from private.attendance_v2_identity_live_revisions(d.employer_id,d.staff_id,p_at) e
    join private.attendance_v2_identity_live_revisions(d.employer_id,d.staff_id,p_at) s
      on s.kind='assignment' and s.version=d.assignment_version and s.employment_contract_id=e.entity_id
    where e.kind='employment' and e.version=d.employment_version and s.organization_id=d.organization_id
      and e.effective_from<=d.scope_from and s.effective_from<=d.scope_from
      and (e.effective_until is null or e.effective_until>=d.contract_valid_until)
      and (s.effective_until is null or s.effective_until>=d.contract_valid_until);
  if contract is null or (p_pending and exists(
    select 1 from private.attendance_v2_identity_live_revisions(d.employer_id,d.staff_id,p_at) r where r.kind='payroll'
      and r.effective_from<d.contract_valid_until and (r.effective_until is null or r.effective_until>d.scope_from))) then return null; end if;
  for t in select z.value entry from pg_catalog.jsonb_array_elements(d.explicit_grants) with ordinality z(value,n) order by z.n loop
    g:=t.entry;
    rule:=g->>'operation';
    if pg_catalog.jsonb_typeof(g) is distinct from 'object'
      or (select count(*) from pg_catalog.jsonb_object_keys(g))<>2
      or rule is null or rule not in ('payroll-simulate','payroll-view-simulation','payroll-finalize','payroll-export-formal','payroll-retrieve-output')
      then return null; end if;
    a:=private.attendance_v2_payroll_setup_human(d.organization_id,d.employer_id,(g->>'actorId')::uuid,p_at);
    if a is null or a->>'personId' in (op->>'personId',independent->>'personId',subject->>'personId')
      or exists(select 1 from pg_catalog.jsonb_array_elements(people) p where p->>'personId'=a->>'personId' and p->>'operation'=rule)
      then return null; end if;
    people:=people||pg_catalog.jsonb_build_array(a||pg_catalog.jsonb_build_object('operation',rule));
  end loop;
  return pg_catalog.jsonb_build_object('subject',subject,'operator',op,'reviewer',independent,'legal',origin,
    'employmentContractId',contract,'grants',people);
exception when data_exception then return null;
end
$$;

create or replace function private.record_attendance_v2_ordinary_payroll_setup(
  p_org uuid,p_employer uuid,p_office uuid,p_staff uuid,p_assignment bigint,p_employment bigint,
  p_from date,p_until date,p_contract_until date,p_grant_until date,p_rate integer,p_responsible bigint,p_reviewer uuid,p_grants jsonb,
  p_office_label text,p_contract_evidence uuid,p_rate_evidence uuid,p_grant_evidence uuid,p_fingerprint text,p_expires timestamptz
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare d private.attendance_v2_ordinary_payroll_setup_cases%rowtype; t timestamptz; result uuid;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_rate is null or p_rate not between 1 and 1000000
    or p_office_label is null or p_office_label<>pg_catalog.btrim(p_office_label)
    or char_length(p_office_label) not between 1 and 120 or p_office_label~'[[:cntrl:]]'
    or p_contract_evidence is null or p_rate_evidence is null or p_grant_evidence is null
    or p_fingerprint is null or p_fingerprint!~'^[a-f0-9]{64}$'
    or p_expires is null or not pg_catalog.isfinite(p_expires)
    or not private.attendance_v2_ordinary_payroll_setup_dates(p_from,p_until,p_contract_until,p_grant_until) then return null; end if;
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for no key update;
  if not found then return null; end if;
  select m.state_version into d.mode_version from private.attendance_v2_office_controls m
    where m.organization_id=p_org and m.mode='formal' for share;
  t:=pg_catalog.clock_timestamp();
  if d.mode_version is null or p_expires<=t or p_expires>t+interval '15 minutes'
    or (p_expires at time zone 'Asia/Tokyo')::date<>(t at time zone 'Asia/Tokyo')::date then return null; end if;
  d.organization_id:=p_org;d.employer_id:=p_employer;d.office_id:=p_office;d.staff_id:=p_staff;
  d.assignment_version:=p_assignment;d.employment_version:=p_employment;d.responsible_version:=p_responsible;
  d.reviewer_id:=p_reviewer;d.operator_id:=(private.attendance_v2_privilege_current_event(p_responsible,t)).holder_actor_id;
  d.scope_from:=p_from;d.scope_until:=p_until;d.contract_valid_until:=p_contract_until;d.grant_valid_until:=p_grant_until;
  d.explicit_grants:=p_grants;d.recorded_at:=t;d.office_label:=p_office_label;
  d.participants:=private.attendance_v2_payroll_setup_parties(d,t,true);
  if d.participants is null
    or private.attendance_v2_payroll_setup_parties(d,pg_catalog.clock_timestamp(),true) is distinct from d.participants
    or pg_catalog.clock_timestamp()>=p_expires then return null; end if;
  insert into private.attendance_v2_ordinary_payroll_setup_cases(organization_id,employer_id,office_id,staff_id,assignment_version,
    employment_version,responsible_version,mode_version,reviewer_id,operator_id,scope_from,scope_until,contract_valid_until,grant_valid_until,
    hourly_yen,office_label,contract_source,rate_source,grant_source,fingerprint,explicit_grants,participants,recorded_at,expires_at)
    values(p_org,p_employer,p_office,p_staff,p_assignment,p_employment,p_responsible,d.mode_version,p_reviewer,d.operator_id,p_from,p_until,
      p_contract_until,p_grant_until,p_rate,p_office_label,p_contract_evidence,p_rate_evidence,p_grant_evidence,p_fingerprint,p_grants,d.participants,t,p_expires)
    returning decision_id into result;
  insert into private.attendance_v2_ordinary_payroll_setup_sources(source_key,decision_id,source_kind)
    select z.key,result,z.kind from (values(p_contract_evidence::text,'contract'),(p_rate_evidence::text,'rate'),
      (p_grant_evidence::text,'grant'),(p_fingerprint,'packet')) z(key,kind) order by z.key collate "C";
  if pg_catalog.clock_timestamp()>=p_expires then raise check_violation; end if;
  return result;
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end
$$;
-- Readback only: an old completed packet still has its immutable original
-- review and receipt. Only a current authorized operator/reviewer receives
-- the terminal status; no pay inputs, amounts, recipient identities or
-- ability to repeat/register are derived from an old proof. Preserve all
-- current participant pins by using the original full parties comparison
-- with only the modern independent legal signer proof as a transient input.
create function private.attendance_v2_payroll_setup_legacy_terminal_roles(
  d private.attendance_v2_ordinary_payroll_setup_cases,p_at timestamptz
) returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare v_copy private.attendance_v2_ordinary_payroll_setup_cases%rowtype;
  v_current jsonb; v_origin jsonb;
begin
  if d.participants->'legal'->>'proofKind' is not null
    or not exists(select 1 from private.attendance_v2_ordinary_payroll_setup_reviews r
      join private.attendance_v2_ordinary_payroll_setup_receipts q on q.decision_id=r.decision_id
      where (r.decision_id,r.reviewer_id,r.review_id,q.organization_id)=(d.decision_id,d.reviewer_id,d.reviewer_ref,d.organization_id)
        and r.confirmed_at>=d.recorded_at and r.confirmed_at<d.expires_at
        and q.created_at>=r.confirmed_at and q.created_at<d.expires_at and q.created_at<=p_at)
    then return false; end if;
  v_origin:=private.attendance_v2_payroll_setup_current_signer(d.organization_id,d.employer_id,p_at,false);
  if v_origin is null
    or (v_origin->>'sourceId',v_origin->>'sourceVersion',v_origin->>'sourceExpiresAt',
        v_origin->>'employerSignerActorId',v_origin->>'employerSignerHumanIdentityId')
      is distinct from (d.participants->'legal'->>'sourceId',d.participants->'legal'->>'sourceVersion',
        d.participants->'legal'->>'sourceExpiresAt',d.participants->'legal'->>'employerSignerActorId',
        d.participants->'legal'->>'employerSignerHumanIdentityId') then return false; end if;
  v_copy:=d;
  v_copy.participants:=pg_catalog.jsonb_set(d.participants,'{legal}',v_origin,false);
  v_current:=private.attendance_v2_payroll_setup_parties(v_copy,p_at,false);
  return v_current is not null and v_current is not distinct from v_copy.participants;
end $$;
revoke all on function private.attendance_v2_payroll_setup_legacy_terminal_roles(private.attendance_v2_ordinary_payroll_setup_cases,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;

create or replace function private.attendance_v2_payroll_setup_state(p_org uuid,p_case uuid,p_reviewing boolean,p_write boolean)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare d private.attendance_v2_ordinary_payroll_setup_cases%rowtype; t timestamptz; won boolean; confirmed boolean;
  ref uuid; org_label text; grants jsonb;
begin
  if pg_catalog.current_setting('transaction_isolation')<>'read committed' or auth.uid() is null
    or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null then return '{"status":"denied"}'::jsonb; end if;
  select * into d from private.attendance_v2_ordinary_payroll_setup_cases w where (w.organization_id,w.decision_id)=(p_org,p_case);
  if not found or auth.uid() is distinct from (case when p_reviewing then d.reviewer_id else d.operator_id end)
    then return '{"status":"denied"}'::jsonb; end if;
  if p_write then
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=d.employer_id for no key update;
  else
    perform 1 from private.attendance_v2_identity_employers e where e.employer_id=d.employer_id for share;
  end if;
  if not found then return '{"status":"denied"}'::jsonb; end if;
  perform 1 from private.attendance_v2_office_controls m where (m.organization_id,m.mode,m.state_version)=(p_org,'formal',d.mode_version) for share;
  if not found or not private.attendance_v2_privilege_lock_session() then return '{"status":"denied"}'::jsonb; end if;
  -- Match the actual browser principal’s current selector inside this
  -- transaction, without deriving any business authority from the profile.
  perform 1 from public.profiles x where x.id=auth.uid() and x.last_organization_id=p_org
    and x.deleted_at is null for share;
  if not found then return '{"status":"denied"}'::jsonb; end if;
  perform 1 from private.attendance_v2_identity_onboarding_sources o
    where o.source_id=(d.participants->'legal'->>'sourceId')::uuid and o.source_version=(d.participants->'legal'->>'sourceVersion')::bigint for share;
  if not found then return '{"status":"denied"}'::jsonb; end if;
  perform 1 from public.organization_members m where m.organization_id=p_org and m.user_id in (
    select (x->>'actorId')::uuid from pg_catalog.jsonb_array_elements(d.participants->'grants') x
    union select d.reviewer_id union select d.operator_id union select (d.participants->'subject'->>'actorId')::uuid
  ) order by m.user_id for share;
  perform 1 from auth.users u where u.id in (
    select (x->>'actorId')::uuid from pg_catalog.jsonb_array_elements(d.participants->'grants') x
    union select d.reviewer_id union select d.operator_id union select (d.participants->'subject'->>'actorId')::uuid
  ) order by u.id for share;
  t:=pg_catalog.clock_timestamp();
  if (select count(*) from private.attendance_v2_ordinary_payroll_setup_sources s
    where s.decision_id=d.decision_id and not exists(
      select 1 from private.attendance_v2_ordinary_payroll_setup_withdrawals w where w.source_key=s.source_key))<>4
    then return '{"status":"held"}'::jsonb; end if;
  select exists(select 1 from private.attendance_v2_ordinary_payroll_setup_receipts o where o.decision_id=d.decision_id) into won;
  if not private.attendance_v2_privilege_session_at(t)
    or (private.attendance_v2_payroll_setup_parties(d,t,not won) is distinct from d.participants
      and not (not p_write and won and private.attendance_v2_payroll_setup_legacy_terminal_roles(d,t)))
    then return '{"status":"denied"}'::jsonb; end if;
  select exists(select 1 from private.attendance_v2_ordinary_payroll_setup_reviews s
    where (s.decision_id,s.reviewer_id,s.review_id)=(d.decision_id,d.reviewer_id,d.reviewer_ref)
      and s.confirmed_at>=d.recorded_at and s.confirmed_at<d.expires_at) into confirmed;
  ref:=case when p_reviewing then d.reviewer_ref else d.operator_ref end;
  if p_reviewing and confirmed then return pg_catalog.jsonb_build_object('status','confirmed','reviewId',ref); end if;
  if not p_reviewing and won and confirmed then return pg_catalog.jsonb_build_object('status','applied','reviewId',ref); end if;
  if t>=d.expires_at or (t at time zone 'Asia/Tokyo')::date<>d.scope_from or (not p_reviewing and not confirmed)
    then return '{"status":"held"}'::jsonb; end if;
  select pg_catalog.btrim(o.name) into org_label from public.organizations o where o.id=p_org and o.deleted_at is null;
  if org_label is null then return '{"status":"denied"}'::jsonb; end if;
  select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('operation',x->'operation','recipientLabel',x->'label') order by i) into grants
    from pg_catalog.jsonb_array_elements(d.participants->'grants') with ordinality list(x,i);
  return pg_catalog.jsonb_build_object('status','ready','review',pg_catalog.jsonb_build_object(
    'decisionId',d.decision_id,'reviewId',ref,'modeVersion',d.mode_version,'expiresAt',d.expires_at,
    'organizationLabel',org_label,'officeLabel',d.office_label,'workerLabel',d.participants->'subject'->'label',
    'scopeFrom',d.scope_from,'scopeUntil',d.scope_until,'contractValidUntil',d.contract_valid_until,'grantValidUntil',d.grant_valid_until,
    'hourlyYen',d.hourly_yen,'grants',grants,'canReauthenticateWithPassword',public.current_user_has_password()));
exception when data_exception or serialization_failure or deadlock_detected then return '{"status":"held"}'::jsonb;
end
$$;
