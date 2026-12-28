-- #573. Explicitly admitted non-payment work, not a way to issue a grant.
-- One organization, employer, office, canonical worker, contract, sealed
-- month and independently selected #421 value per admission. No payroll
-- data, authority, sensitive material or switch is installed by default.
create table private.attendance_v2_payroll_verifications (
  verification_id uuid primary key default gen_random_uuid(),
  organization_id uuid not null, employer_id uuid not null, office_id uuid not null, staff_id uuid not null,
  contract_id uuid not null, period_start date not null, period_end date not null,
  close_case_id uuid not null references private.attendance_v2_month_close_artifacts(case_id),
  value_version uuid not null references private.attendance_v2_payroll_ordinary_value_selections(selection_id),
  basis_pin text not null check (basis_pin~'^[a-f0-9]{64}$'),
  previous_id uuid references private.attendance_v2_payroll_verifications(verification_id),
  lineage jsonb not null check (jsonb_typeof(lineage)='object'),
  actors uuid[] not null check (array_ndims(actors)=1 and array_lower(actors,1)=1 and cardinality(actors)=5),
  participants jsonb not null check (jsonb_typeof(participants)='array' and jsonb_array_length(participants)=5),
  review_id uuid not null unique default gen_random_uuid(),
  final_id uuid not null unique default gen_random_uuid(),
  release_id uuid not null unique default gen_random_uuid(),
  fingerprint text not null unique check (fingerprint~'^[a-f0-9]{64}$'),
  recorded_at timestamptz not null, expires_at timestamptz not null check (expires_at>recorded_at),
  check(period_end=(period_start+interval '1 month')::date and extract(day from period_start)=1)
);
create index attendance_v2_payroll_verifications_scope
  on private.attendance_v2_payroll_verifications(employer_id,contract_id,period_start);
create index attendance_v2_payroll_verifications_inbox
  on private.attendance_v2_payroll_verifications(organization_id,close_case_id);
create table private.attendance_v2_payroll_verification_events (
  event_id uuid primary key default gen_random_uuid(),
  verification_id uuid not null references private.attendance_v2_payroll_verifications,
  stage text not null check (stage in ('review','finalize','release','issue','retrieve')),
  actor_id uuid not null, person_id uuid not null, request_id uuid not null,
  grant_version bigint not null, action_pin text not null check (action_pin~'^[a-f0-9]{64}$'),
  evidence_pin text not null check (evidence_pin~'^[a-f0-9]{64}$'),
  -- Store the exact calculation window, value, dependencies and components
  -- once, bound to every later immutable event by verification_id and pin.
  snapshot jsonb check ((snapshot is not null)=(stage='review') and jsonb_typeof(snapshot)='object'),
  recorded_at timestamptz not null, unique(actor_id,request_id)
);
create unique index attendance_v2_payroll_verification_single_stage
  on private.attendance_v2_payroll_verification_events(verification_id,stage) where stage<>'retrieve';
create index attendance_v2_payroll_verification_history
  on private.attendance_v2_payroll_verification_events(verification_id,stage,recorded_at);
-- Never extend the original admission. A new decision window after
-- finalization binds a fresh proof target to that same immutable event.
create table private.attendance_v2_payroll_verification_renewals (
  renewal_id uuid primary key default gen_random_uuid(),
  verification_id uuid not null references private.attendance_v2_payroll_verifications,
  prior_action_id uuid not null unique check(prior_action_id<>renewal_id),
  finalized_event_id uuid not null references private.attendance_v2_payroll_verification_events,
  recorded_at timestamptz not null, expires_at timestamptz not null check(expires_at>recorded_at),
  unique(verification_id,renewal_id)
);
create table private.attendance_v2_payroll_verification_materials (
  evidence_id uuid primary key,
  verification_id uuid not null references private.attendance_v2_payroll_verifications,
  renewal_id uuid, foreign key(verification_id,renewal_id)
    references private.attendance_v2_payroll_verification_renewals(verification_id,renewal_id),
  purpose text not null check (purpose in ('source','independent','withdrawal')),
  fingerprint text unique check (fingerprint~'^[a-f0-9]{64}$'),
  check((purpose='source')=(fingerprint is not null)),
  check(purpose<>'withdrawal' or renewal_id is null),
  recorded_at timestamptz not null, unique nulls not distinct(verification_id,renewal_id,purpose)
);
do $$
declare t text;
begin
  foreach t in array array['attendance_v2_payroll_verifications','attendance_v2_payroll_verification_materials',
                           'attendance_v2_payroll_verification_events','attendance_v2_payroll_verification_renewals'] loop
    execute format('alter table private.%I enable row level security',t);
    execute format('alter table private.%I force row level security',t);
    execute format('revoke all on table private.%I from public,anon,authenticated,service_role,mcp_import',t);
    execute format('create trigger payroll_verification_immutable before update or delete or truncate on private.%I
      for each statement execute function private.attendance_v2_privilege_immutable()',t);
  end loop;
end $$;

-- Use the exact #231 assignment and scope accepted by its authority
-- functions. A verification may consume only a covered single month.
-- No synthetic #230 case is written and no #230 result is reused.
create function private.attendance_v2_verification_payroll_scope(
  v private.attendance_v2_payroll_ordinary_value_offers
) returns private.attendance_v2_ordinary_payroll_cases
language sql stable security invoker set search_path='' as $$
  select jsonb_populate_record(null::private.attendance_v2_ordinary_payroll_cases,jsonb_build_object(
    'organization_id',v.organization_id,'employer_id',v.employer_id,'office_id',v.office_id,'staff_id',v.staff_id,
    'binding_version',v.binding_version,'payroll_version',v.payroll_version,'mode_version',v.mode_version,
    'rate_version',v.rate_version,'period_start',d.scope_from,'period_end',d.scope_until))
  from private.attendance_v2_ordinary_payroll_setup_receipts r
  join private.attendance_v2_ordinary_payroll_setup_cases d on d.decision_id=r.decision_id
  where (r.organization_id,d.organization_id,d.employer_id,d.office_id,d.staff_id,d.mode_version,
         r.binding_version,r.payroll_version,r.rate_version)=
        (v.organization_id,v.organization_id,v.employer_id,v.office_id,v.staff_id,v.mode_version,
         v.binding_version,v.payroll_version,v.rate_version)
    and d.scope_from<=v.effective_from and d.scope_until>=v.effective_until
$$;

-- Order: independent review, independent finalization, release, issue,
-- retrieval. An account alias cannot occupy a second position. The actual
-- actor must also pass the current live-session checks in migration 512.
create function private.attendance_v2_verification_parties(
  c private.attendance_v2_ordinary_payroll_cases,p_actors uuid[],p_at timestamptz
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  people jsonb:='[]'::jsonb; grant_proof jsonb; view_proof jsonb;
  operations constant text[]:=array['payroll-finalize','payroll-finalize','payroll-export-formal',
                                    'payroll-export-formal','payroll-retrieve-output'];
begin
  if c.organization_id is null or p_at is null or not coalesce(array_ndims(p_actors)=1 and array_lower(p_actors,1)=1
    and cardinality(p_actors)=5 and (select count(distinct id) from unnest(p_actors) x(id))=5,false)
    then return null; end if;
  perform 1 from auth.users u where u.id=any(p_actors) order by u.id for share;
  perform 1 from public.organization_members m where m.organization_id=c.organization_id and m.user_id=any(p_actors)
    order by m.user_id for share;
  for i in 1..5 loop
    grant_proof:=private.attendance_v2_ordinary_payroll_authority(c,p_actors[i],operations[i],p_at);
    if grant_proof->>'personId' is null or exists(select 1 from jsonb_array_elements(people) x(v)
       where x.v->'grant'->'personId'=grant_proof->'personId') then return null; end if;
    view_proof:=null;
    if i<=3 then
      view_proof:=private.attendance_v2_ordinary_payroll_authority(c,p_actors[i],'payroll-view-simulation',p_at);
      if view_proof->'personId' is distinct from grant_proof->'personId' then return null; end if;
    end if;
    people:=people||jsonb_build_array(jsonb_build_object('operation',operations[i],'grant',grant_proof,'view',view_proof));
  end loop;
  return people;
end $$;

-- One direct authorized reseal only. An issued record can be followed
-- solely by a signed difference; no file issuance is proof of payment.
-- A different rate, source, master, rule or a skipped link stays held.
create function private.attendance_v2_verification_lineage(
  v private.attendance_v2_payroll_ordinary_value_offers,p_previous uuid
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  prior_value uuid;
  old_value private.attendance_v2_payroll_ordinary_value_offers%rowtype;
  reopening private.attendance_v2_month_reopen_events%rowtype;
  old_record uuid; old_issue uuid; old_snapshot jsonb; changed jsonb;
begin
  if p_previous is null then return '{"kind":"initial"}'::jsonb; end if;
  select f.value_version,r.event_id,i.event_id,b.snapshot into strict prior_value,old_record,old_issue,old_snapshot
    from private.attendance_v2_payroll_verifications f
    join private.attendance_v2_payroll_verification_events r on r.verification_id=f.verification_id and r.stage='finalize'
    join private.attendance_v2_payroll_verification_events b on b.verification_id=f.verification_id and b.stage='review'
      and b.evidence_pin=r.evidence_pin and private.attendance_v2_month_close_hash(b.snapshot)=b.evidence_pin
    left join private.attendance_v2_payroll_verification_events i on i.verification_id=f.verification_id and i.stage='issue'
    where f.verification_id=p_previous and f.previous_id is null
      and (f.organization_id,f.employer_id,f.office_id,f.staff_id,f.contract_id,f.period_start,f.period_end)=
          (v.organization_id,v.employer_id,v.office_id,v.staff_id,v.contract_id,v.effective_from,v.effective_until)
      and not exists(select 1 from private.attendance_v2_payroll_verification_materials m
        where m.verification_id=f.verification_id and m.purpose='withdrawal');
  select o.* into strict old_value from private.attendance_v2_payroll_ordinary_value_offers o
    where o.offer_id=prior_value and o.offer_id=v.expected_previous and o.close_result_version<v.close_result_version
      and (o.binding_version,o.payroll_version,o.mode_version,o.source_selection_id,o.master_selection_id,o.rate_version,o.rule_version)=
          (v.binding_version,v.payroll_version,v.mode_version,v.source_selection_id,v.master_selection_id,v.rate_version,v.rule_version)
      and not exists(select 1 from private.attendance_v2_payroll_ordinary_value_withdrawals w where w.offer_id=o.offer_id);
  select e.* into strict reopening from private.attendance_v2_month_reopen_events e
    join private.attendance_v2_month_reseal_links l on l.reopen_reference=e.reference_id
    where (l.result_version,l.organization_id,l.employer_id,l.office_id,l.worker_id,l.period_start,e.prior_result_version,e.mode_version)=
          (v.close_result_version,v.organization_id,v.employer_id,v.office_id,v.staff_id,v.effective_from,old_value.close_result_version,v.mode_version);
  select private.attendance_v2_single_reseal_day(a.days,b.days) into strict changed
    from private.attendance_v2_month_close_artifacts a join private.attendance_v2_month_close_artifacts b
      on (b.organization_id,b.employer_id,b.office_id,b.worker_id,b.period_start,b.period_end_exclusive,b.mode_version)=
         (a.organization_id,a.employer_id,a.office_id,a.worker_id,a.period_start,a.period_end_exclusive,a.mode_version)
    where (a.case_id,a.result_version,a.head_version)=(old_value.close_case_id,old_value.close_result_version,reopening.prior_head_version)
      and (b.case_id,b.result_version)=(v.close_case_id,v.close_result_version)
      and a.days=old_snapshot->'value'->'basis'->'closed'->'days';
  if private.attendance_v2_reseal_matches_event(changed,reopening) is distinct from true then return null; end if;
  return jsonb_build_object('kind',case when old_issue is null then 'replacement' else 'adjustment' end,
    'priorRecordId',old_record,'priorIssuanceId',old_issue,'priorSeconds',old_snapshot->'amount'->'workedSeconds',
    'priorGrossYen',old_snapshot->'amount'->'grossYen','reopenReference',reopening.reference_id,
    'priorCloseVersion',old_value.close_result_version,'changedDay',reopening.corrected_work_date);
exception when data_exception or no_data_found or too_many_rows then return null;
end $$;

-- The caller holds the same employer lock as #230, #321, #360 and #421.
-- Even a withdrawn finalized verification is history and cannot be replaced
-- by a new first result. Expired unfinished work needs new custody material.
create function private.attendance_v2_verification_reserved(
  p_employer uuid,p_contract uuid,p_start date,p_end date,p_at timestamptz,p_self uuid,p_previous uuid
) returns boolean language sql stable security invoker set search_path='' as $$
  select exists (
    select 1 from private.attendance_v2_payroll_verifications f
    where (f.employer_id,f.contract_id)=(p_employer,p_contract)
      and f.period_start<p_end and p_start<f.period_end
      and f.verification_id is distinct from p_self and f.verification_id is distinct from p_previous
      and (exists(select 1 from private.attendance_v2_payroll_verification_events e
                   where e.verification_id=f.verification_id and e.stage='finalize')
        or (f.expires_at>p_at and not exists(select 1 from private.attendance_v2_payroll_verification_materials m
                    where m.verification_id=f.verification_id and m.purpose='withdrawal')))
  )
$$;

-- Do not allow a later legacy gross result to coexist with an admission.
-- No change for unconnected legacy contracts or non-overlapping months.
create function private.attendance_v2_guard_legacy_payroll_verification()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare contract uuid;
begin
  select i.entity_id into contract from private.attendance_v2_identity_revisions i
    where (i.employer_id,i.version,i.kind)=(new.employer_id,new.payroll_version,'payroll');
  if contract is not null and private.attendance_v2_verification_reserved(new.employer_id,contract,
    new.period_start,new.period_end,clock_timestamp(),null,null) then raise check_violation; end if;
  return new;
end $$;
create trigger prevent_overlapping_payroll_verification before insert on private.attendance_v2_ordinary_payroll_cases
  for each row execute function private.attendance_v2_guard_legacy_payroll_verification();

create function private.attendance_v2_verification_evidence_distinct(ids uuid[])
returns boolean language sql stable security invoker set search_path='' as $$
  select private.attendance_v2_allocation_value_evidence_is_new(ids)
    and not exists(select 1 from private.attendance_v2_allocation_value_materials m where m.evidence_id=any(ids))
    and not exists(select 1 from private.attendance_v2_payroll_source_evidence_keys m where m.evidence_id=any(ids))
    and not exists(select 1 from private.attendance_v2_payroll_item_master_evidence_keys m where m.evidence_id=any(ids))
    and not exists(select 1 from private.attendance_v2_ordinary_payroll_offer_evidence_keys m where m.evidence_id=any(ids))
    and not exists(select 1 from private.attendance_v2_ordinary_payroll_setup_sources m where m.source_key=any(ids::text[]))
$$;

-- Custodian checks applicability, non-payment use and this exact assignment
-- against independent materials. Source/master/value approval alone confers
-- no review, issuance or retrieval authority.
create function private.admit_attendance_v2_payroll_verification(
  p_org uuid,p_value uuid,p_previous uuid,p_actors uuid[],p_source uuid,p_independent uuid,
  p_fingerprint text,p_expires timestamptz
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare
  v private.attendance_v2_payroll_ordinary_value_offers%rowtype;
  c private.attendance_v2_ordinary_payroll_cases%rowtype;
  evidence jsonb; lineage jsonb; participants jsonb; t timestamptz; created uuid;
begin
  if current_setting('transaction_isolation')<>'read committed' or p_org is null or p_value is null
    or p_fingerprint is null or p_fingerprint!~'^[a-f0-9]{64}$' or p_expires is null or not isfinite(p_expires)
    or private.attendance_v2_verification_evidence_distinct(array[p_source,p_independent]) is distinct from true
  then return null; end if;
  select o.* into strict v from private.attendance_v2_payroll_ordinary_value_offers o
    where (o.organization_id,o.offer_id)=(p_org,p_value);
  perform 1 from private.attendance_v2_identity_employers e where e.employer_id=v.employer_id for update;
  if not found then return null; end if;
  t:=clock_timestamp();
  if p_expires<=t or p_expires>t+interval '30 minutes' or (p_expires at time zone 'Asia/Tokyo')::date<>(t at time zone 'Asia/Tokyo')::date
    or private.attendance_v2_verification_reserved(v.employer_id,v.contract_id,v.effective_from,v.effective_until,t,null,p_previous)
    or exists(select 1 from private.attendance_v2_ordinary_payroll_cases x
      join private.attendance_v2_identity_revisions i on i.version=x.payroll_version and i.kind='payroll'
      where (i.employer_id,i.entity_id)=(v.employer_id,v.contract_id)
        and x.period_start<v.effective_until and v.effective_from<x.period_end)
    or exists(select 1 from private.attendance_v2_ordinary_payroll_offers x
      where (x.employer_id,x.payroll_version,x.period_start)=(v.employer_id,v.payroll_version,v.effective_from)
        and x.expires_at>t and not exists(select 1 from private.attendance_v2_ordinary_payroll_offer_withdrawals w where w.offer_id=x.offer_id))
  then return null; end if;
  evidence:=private.resolve_attendance_v2_payroll_ordinary_value(p_org,v.employer_id,v.office_id,v.staff_id,
    v.binding_version,v.payroll_version,v.contract_id,v.effective_from,v.effective_until,p_value);
  if evidence->'basis'->'source'->>'sourceKind' is distinct from 'internal'
    or evidence->'basis'->'master'->'rounding'->>'amountMode' is distinct from 'none'
  then return null; end if;
  c:=private.attendance_v2_verification_payroll_scope(v);
  participants:=private.attendance_v2_verification_parties(c,p_actors,clock_timestamp());
  lineage:=private.attendance_v2_verification_lineage(v,p_previous);
  if participants is null or lineage is null or (p_previous is not null and not exists(
    select 1 from private.attendance_v2_payroll_verifications p
    where p.verification_id=p_previous and p.actors=p_actors and p.participants=private.attendance_v2_verification_parties(c,p_actors,t)))
    then return null; end if;
  insert into private.attendance_v2_payroll_verifications(organization_id,employer_id,office_id,staff_id,contract_id,
    period_start,period_end,close_case_id,value_version,basis_pin,previous_id,lineage,actors,participants,fingerprint,recorded_at,expires_at)
    values(p_org,v.employer_id,v.office_id,v.staff_id,v.contract_id,v.effective_from,v.effective_until,v.close_case_id,
      p_value,private.attendance_v2_month_close_hash(evidence),p_previous,lineage,p_actors,participants,p_fingerprint,t,p_expires)
    returning verification_id into created;
  insert into private.attendance_v2_payroll_verification_materials(evidence_id,verification_id,purpose,recorded_at,fingerprint)
    values(p_source,created,'source',t,p_fingerprint),(p_independent,created,'independent',t,null);
  insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome,details)
    values(p_org,'attendance_v2.payroll-verification.admitted','attendance_v2_payroll_verification',created::text,p_source::text,
      'success',jsonb_build_object('verificationOnly',true,'periodStart',v.effective_from,'kind',lineage->'kind'));
  if clock_timestamp()>=p_expires or private.attendance_v2_verification_parties(c,p_actors,clock_timestamp()) is distinct from participants
    or private.resolve_attendance_v2_payroll_ordinary_value(p_org,v.employer_id,v.office_id,v.staff_id,
      v.binding_version,v.payroll_version,v.contract_id,v.effective_from,v.effective_until,p_value) is distinct from evidence
    or clock_timestamp()>=p_expires then raise check_violation; end if;
  return created;
exception when data_exception or no_data_found or too_many_rows or integrity_constraint_violation
  or serialization_failure or deadlock_detected then return null;
end $$;

-- Every original or renewed decision has exactly two distinct materials.
-- Bind the entire chain, including any earlier settled result, to the
-- operation. Withdrawal or reuse by another source invalidates the chain.
create function private.attendance_v2_verification_material_pins(p_id uuid,p_previous uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_agg(jsonb_build_array(m.evidence_id,m.renewal_id,m.purpose,m.fingerprint) order by m.evidence_id)
  from private.attendance_v2_payroll_verification_materials m
  where m.verification_id in (p_id,p_previous)
  having bool_and(m.purpose<>'withdrawal')
    and count(*)=(case when p_previous is null then 2 else 4 end)+2*(
      select count(*) from private.attendance_v2_payroll_verification_renewals r
      where r.verification_id in (p_id,p_previous))
    and private.attendance_v2_verification_evidence_distinct(array_agg(m.evidence_id))
$$;

-- A protected second intake can request release approval for an expired,
-- still unissued final record. No amendment to that record, no revival of a
-- previous grant or proof, and no parallel window. The release officer must
-- still reauthenticate against the NEW step after full #422 reconciliation.
create function private.renew_attendance_v2_payroll_verification(
  p_org uuid,p_verification uuid,p_finalized_event uuid,p_prior_action uuid,
  p_source uuid,p_independent uuid,p_fingerprint text,p_expires timestamptz
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare
  f private.attendance_v2_payroll_verifications%rowtype;
  r private.attendance_v2_payroll_verification_renewals%rowtype;
  v private.attendance_v2_payroll_ordinary_value_offers%rowtype;
  c private.attendance_v2_ordinary_payroll_cases%rowtype;
  t timestamptz; created uuid; reviewed jsonb; evidence jsonb;
begin
  if current_setting('transaction_isolation')<>'read committed' or p_expires is null or not isfinite(p_expires)
    or p_fingerprint is null or p_fingerprint!~'^[a-f0-9]{64}$'
    or private.attendance_v2_verification_evidence_distinct(array[p_source,p_independent]) is distinct from true
  then return null; end if;
  select x.* into strict f from private.attendance_v2_payroll_verifications x
    join private.attendance_v2_identity_employers e on e.employer_id=x.employer_id
    where (x.organization_id,x.verification_id)=(p_org,p_verification) for update of e;
  select a.snapshot into strict reviewed from private.attendance_v2_payroll_verification_events a
    join private.attendance_v2_payroll_verification_events b on b.verification_id=a.verification_id
    where a.verification_id=p_verification and a.stage='review' and b.stage='finalize' and b.event_id=p_finalized_event
      and a.evidence_pin=b.evidence_pin and private.attendance_v2_month_close_hash(a.snapshot)=a.evidence_pin;
  select x.* into r from private.attendance_v2_payroll_verification_renewals x
    where x.verification_id=p_verification order by x.expires_at desc limit 1;
  t:=clock_timestamp();
  if p_prior_action is distinct from coalesce(r.renewal_id,f.release_id) or coalesce(r.expires_at,f.expires_at)>t
    or p_expires<=t or p_expires>t+interval '30 minutes'
    or (p_expires at time zone 'Asia/Tokyo')::date<>(t at time zone 'Asia/Tokyo')::date
    or exists(select 1 from private.attendance_v2_payroll_verification_events e
      where e.verification_id=p_verification and e.stage in ('release','issue','retrieve'))
    or private.attendance_v2_verification_material_pins(p_verification,f.previous_id) is null
    or private.attendance_v2_verification_reserved(f.employer_id,f.contract_id,f.period_start,f.period_end,t,p_verification,f.previous_id)
  then return null; end if;
  select o.* into strict v from private.attendance_v2_payroll_ordinary_value_offers o where o.offer_id=f.value_version;
  c:=private.attendance_v2_verification_payroll_scope(v);
  evidence:=private.resolve_attendance_v2_payroll_ordinary_value(p_org,f.employer_id,f.office_id,f.staff_id,
    v.binding_version,v.payroll_version,f.contract_id,f.period_start,f.period_end,f.value_version);
  if evidence is null or evidence is distinct from reviewed->'value'
    or private.attendance_v2_month_close_hash(evidence) is distinct from f.basis_pin
    or private.attendance_v2_verification_lineage(v,f.previous_id) is distinct from f.lineage
    or private.attendance_v2_verification_parties(c,f.actors,clock_timestamp()) is distinct from f.participants
  then return null; end if;
  insert into private.attendance_v2_payroll_verification_renewals(
    verification_id,prior_action_id,finalized_event_id,recorded_at,expires_at)
    values(p_verification,p_prior_action,p_finalized_event,t,p_expires) returning renewal_id into created;
  insert into private.attendance_v2_payroll_verification_materials(
    evidence_id,verification_id,renewal_id,purpose,recorded_at,fingerprint)
    values(p_source,p_verification,created,'source',t,p_fingerprint),(p_independent,p_verification,created,'independent',t,null);
  insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome,details)
    values(p_org,'attendance_v2.payroll-verification.renewed','attendance_v2_payroll_verification',p_verification::text,
      p_source::text,'success',jsonb_build_object('verificationOnly',true,'eventId',p_finalized_event,'renewalId',created));
  if private.attendance_v2_verification_material_pins(p_verification,f.previous_id) is null
    or private.attendance_v2_verification_parties(c,f.actors,clock_timestamp()) is distinct from f.participants
    or private.resolve_attendance_v2_payroll_ordinary_value(p_org,f.employer_id,f.office_id,f.staff_id,
      v.binding_version,v.payroll_version,f.contract_id,f.period_start,f.period_end,f.value_version) is distinct from evidence
    or clock_timestamp()>=p_expires then raise check_violation; end if;
  return created;
exception when data_exception or no_data_found or too_many_rows or integrity_constraint_violation
  or serialization_failure or deadlock_detected then return null;
end $$;

create function private.withdraw_attendance_v2_payroll_verification(p_org uuid,p_verification uuid,p_basis uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
begin
  if current_setting('transaction_isolation')<>'read committed'
    or private.attendance_v2_verification_evidence_distinct(array[p_basis]) is distinct from true then return false; end if;
  perform 1 from private.attendance_v2_identity_employers e join private.attendance_v2_payroll_verifications f
    on f.employer_id=e.employer_id where (f.organization_id,f.verification_id)=(p_org,p_verification) for update of e;
  if not found then return false; end if;
  insert into private.attendance_v2_payroll_verification_materials(evidence_id,verification_id,purpose,recorded_at)
    values(p_basis,p_verification,'withdrawal',clock_timestamp());
  insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome,details)
    values(p_org,'attendance_v2.payroll-verification.withdrawn','attendance_v2_payroll_verification',p_verification::text,
      p_basis::text,'success',jsonb_build_object('verificationOnly',true));
  return true;
exception when data_exception or integrity_constraint_violation or serialization_failure or deadlock_detected then return false;
end $$;

revoke all on function
  private.attendance_v2_verification_payroll_scope(private.attendance_v2_payroll_ordinary_value_offers),
  private.attendance_v2_verification_parties(private.attendance_v2_ordinary_payroll_cases,uuid[],timestamptz),
  private.attendance_v2_verification_lineage(private.attendance_v2_payroll_ordinary_value_offers,uuid),
  private.attendance_v2_verification_reserved(uuid,uuid,date,date,timestamptz,uuid,uuid),
  private.attendance_v2_guard_legacy_payroll_verification(),
  private.attendance_v2_verification_evidence_distinct(uuid[]),
  private.attendance_v2_verification_material_pins(uuid,uuid),
  private.admit_attendance_v2_payroll_verification(uuid,uuid,uuid,uuid[],uuid,uuid,text,timestamptz),
  private.renew_attendance_v2_payroll_verification(uuid,uuid,uuid,uuid,uuid,uuid,text,timestamptz),
  private.withdraw_attendance_v2_payroll_verification(uuid,uuid,uuid)
  from public,anon,authenticated,service_role,mcp_import;
