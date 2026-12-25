-- #303: protected, single economic item/confirmed occurrence claim.
-- Source evidence and master are attested separately from an employee's
-- measured operand. Nothing here creates a payroll result or a payment.
-- Requires the new protected #330 allocation purposes (440).
create table private.attendance_v2_allocation_claim_offers (
 offer_id uuid primary key default pg_catalog.gen_random_uuid(),
 previous_id uuid unique references private.attendance_v2_allocation_claim_offers(offer_id),
 organization_id uuid not null,employer_id uuid not null,office_id uuid not null,worker_id uuid not null,
 subject_person_id uuid not null,subject_actor_id uuid not null,
 worker_binding bigint not null references private.attendance_v2_privilege_bindings(version),
 payroll_binding bigint not null references private.attendance_v2_privilege_bindings(version),
 assignment_version bigint not null,employment_version bigint not null,payroll_version bigint not null,contract_id uuid not null,
 mode_version bigint not null,work_date date not null,period_from date not null,period_until date not null,
 master_selection uuid not null references private.attendance_v2_payroll_item_master_selections(selection_id),
 item_id uuid not null,economic_key uuid not null,
 occurrence_id uuid not null,economic_claim_id uuid not null,report_id uuid not null,
 source_id uuid not null unique,source_fingerprint text not null unique check(source_fingerprint~'^[a-f0-9]{64}$'),
 policy_basis_id uuid not null,independent_basis_id uuid not null,
 basis_pin text not null check(basis_pin~'^[a-f0-9]{64}$'),
 item_kind text not null check(item_kind in ('allowance','expense')),
 valuation_unit text not null check(valuation_unit in ('visit','distance','actual-cost')),
 item_label text not null check(char_length(item_label) between 1 and 120 and item_label=pg_catalog.btrim(item_label) and item_label!~'[[:cntrl:]]'),
 submit_grant bigint not null references private.attendance_v2_privilege_events(version),
 confirm_grant bigint not null references private.attendance_v2_privilege_events(version),
 confirmer_actor_id uuid not null,confirmer_person_id uuid not null,
 submit_ref uuid not null unique default pg_catalog.gen_random_uuid(),
 confirm_ref uuid not null unique default pg_catalog.gen_random_uuid(),
 recorded_at timestamptz not null,submit_until timestamptz not null,
 check(pg_catalog.isfinite(work_date) and pg_catalog.isfinite(period_from) and pg_catalog.isfinite(period_until)
   and period_from<=work_date and work_date<period_until),
 check(submit_until>recorded_at and submit_until<=recorded_at+interval '30 minutes'),
 check(subject_actor_id<>confirmer_actor_id and subject_person_id<>confirmer_person_id and submit_grant<>confirm_grant),
 check(worker_binding<>payroll_binding and submit_ref<>confirm_ref),
 check(source_id<>policy_basis_id and source_id<>independent_basis_id and policy_basis_id<>independent_basis_id),
 check(previous_id is distinct from offer_id),
 check((valuation_unit='visit' and item_kind='allowance') or valuation_unit='distance'
      or (valuation_unit='actual-cost' and item_kind='expense'))
);
-- An occurrence and economic item are a protected canonical pairing, never a
-- count of reports. Keep reservation even if expired, returned or withdrawn.
create unique index allocation_claim_economic_root on private.attendance_v2_allocation_claim_offers(employer_id,economic_claim_id) where previous_id is null;
create unique index allocation_claim_occurrence_root on private.attendance_v2_allocation_claim_offers(employer_id,worker_id,occurrence_id,economic_key) where previous_id is null;
create unique index allocation_claim_report_root on private.attendance_v2_allocation_claim_offers(employer_id,worker_id,report_id,economic_key) where previous_id is null;
create unique index allocation_claim_occurrence_item_root on private.attendance_v2_allocation_claim_offers(employer_id,worker_id,occurrence_id,item_id) where previous_id is null;
create unique index allocation_claim_report_item_root on private.attendance_v2_allocation_claim_offers(employer_id,worker_id,report_id,item_id) where previous_id is null;
create index allocation_claim_worker_scope on private.attendance_v2_allocation_claim_offers(organization_id,worker_binding,work_date);
create table private.attendance_v2_allocation_claim_materials (
 evidence_id uuid primary key,offer_id uuid not null references private.attendance_v2_allocation_claim_offers,
 purpose text not null check(purpose in ('source','policy','independent','withdrawal')),unique(offer_id,purpose)
);
create table private.attendance_v2_allocation_claim_submissions (
 offer_id uuid primary key references private.attendance_v2_allocation_claim_offers,
 actor_id uuid not null,person_id uuid not null,grant_version bigint not null,
 -- Canonical raw decimal string, no float conversion and no rounding.
 operand text not null,submitted_at timestamptz not null
);
create table private.attendance_v2_allocation_claim_reviews (
 offer_id uuid primary key references private.attendance_v2_allocation_claim_submissions,
 actor_id uuid not null,person_id uuid not null,grant_version bigint not null,
 decision text not null check(decision in ('confirmed','returned')),
 recorded_at timestamptz not null
);
create table private.attendance_v2_allocation_claim_withdrawals (
 offer_id uuid primary key references private.attendance_v2_allocation_claim_offers,
 basis_id uuid not null unique,withdrawn_at timestamptz not null
);
do $$declare t text;begin
 foreach t in array array['offers','materials','submissions','reviews','withdrawals'] loop
  t:='attendance_v2_allocation_claim_'||t;
  execute pg_catalog.format('alter table private.%I enable row level security',t);
  execute pg_catalog.format('alter table private.%I force row level security',t);
  execute pg_catalog.format('revoke all on table private.%I from public,anon,authenticated,service_role,mcp_import',t);
  execute pg_catalog.format('create trigger allocation_claim_immutable before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end$$;

-- One proven occurrence per visit item. Distance (km) and actual expense
-- (JPY) accept nonnegative, bounded original precision, never a truncation.
-- Other units/quantities require a different approved source contract.
create function private.attendance_v2_allocation_operand(p_unit text,p_operand text)
returns boolean language sql immutable security invoker set search_path='' as $$
 select coalesce(case p_unit
  when 'visit' then p_operand in ('0','1')
  when 'distance' then length(p_operand)<=16 and p_operand !~ '[[:cntrl:][:space:]]' and p_operand~'^(0|[1-9][0-9]{0,5})(\.[0-9]{1,6})?$'
  when 'actual-cost' then length(p_operand)<=18 and p_operand !~ '[[:cntrl:][:space:]]' and p_operand~'^(0|[1-9][0-9]{0,7}|100000000)(\.[0-9]{1,6})?$'
    and (case when p_operand~'^(0|[1-9][0-9]{0,7}|100000000)(\.[0-9]{1,6})?$' then p_operand::numeric<=100000000 else false end)
  else false end,false)
$$;

-- One exact visit-day observation, retaining source metadata privately.
-- No economic value is derived from the native provider or report.
create function private.attendance_v2_allocation_claim_visit_evidence(o private.attendance_v2_allocation_claim_offers,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare scope_pin jsonb;actual jsonb;meta jsonb;report_ref jsonb;
begin
 scope_pin:=private.attendance_v2_approved_actual_day_scope(o.organization_id,o.employer_id,o.office_id,o.worker_id,
   o.assignment_version,o.employment_version,o.work_date,o.mode_version,p_at);
 if scope_pin is null or scope_pin->>'person' is distinct from o.subject_person_id::text
   or scope_pin->>'actor' is distinct from o.subject_actor_id::text
   or scope_pin->'selection'->>'sourceSelection' is distinct from 'care_records' then return null;end if;
 -- Verified whole-duty evidence; it does not itself prove an eligible visit
 -- count, distance, receipt amount, or the financial policy.
 actual:=private.attendance_v2_visit_duty_approved_snapshot(o.organization_id,o.employer_id,o.office_id,o.worker_id,
   o.assignment_version,o.employment_version,o.work_date,o.mode_version,p_at,scope_pin);
 if actual->>'status' is distinct from 'confirmed' or actual->>'sourceKind' is distinct from 'visit-duty'
   or actual->>'sourcePin' is null then return null;end if;
 meta:=private.attendance_v2_visit_duty_native_meta(o.organization_id,(scope_pin->>'legacyStaff')::uuid,o.work_date,p_at);
 if meta is null or jsonb_typeof(meta->'refs') is distinct from 'array' then return null;end if;
 select v into strict report_ref from jsonb_array_elements(meta->'refs') q(v) where v->>'reportId'=o.report_id::text;
 if report_ref->>'sourceRevisionId' is null or report_ref->>'approvalBearingRevisionId' is null
  or private.attendance_v2_visit_duty_approved_snapshot(o.organization_id,o.employer_id,o.office_id,o.worker_id,
    o.assignment_version,o.employment_version,o.work_date,o.mode_version,pg_catalog.clock_timestamp(),scope_pin) is distinct from actual
 then return null;end if;
 return pg_catalog.jsonb_build_object('scope',scope_pin,'actual',actual,'meta',meta,'reportRef',report_ref);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end$$;

-- The V1 report writer does not participate in the employer lock. Re-sample
-- ALL visit scope, confirmed actual and source metadata after the last
-- potentially blocking master lookup, not just the original report ref.
create function private.attendance_v2_allocation_claim_source_and_master(o private.attendance_v2_allocation_claim_offers,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare first_visit jsonb;latest_visit jsonb;master jsonb;item jsonb;
begin
 first_visit:=private.attendance_v2_allocation_claim_visit_evidence(o,p_at);
 if first_visit is null then return null;end if;
 -- The master resolver proves an independently selected current contract/
 -- item policy version and #231 basis for exactly this month.
 master:=private.resolve_attendance_v2_payroll_item_master(o.organization_id,o.employer_id,o.office_id,o.worker_id,
   o.payroll_binding,o.payroll_version,o.contract_id,o.period_from,o.period_until,o.master_selection);
 if master is null then return null;end if;
 select v into strict item from jsonb_array_elements(master->'items') q(v) where v->>'itemId'=o.item_id::text;
 if (item->>'kind',item->>'valuationUnit',item->>'economicKey',item->>'label') is distinct from
   (o.item_kind,o.valuation_unit,o.economic_key::text,o.item_label) then return null;end if;
 if not ((o.valuation_unit='visit' and o.item_kind='allowance') or o.valuation_unit='distance'
   or (o.valuation_unit='actual-cost' and o.item_kind='expense')) then return null;end if;
 latest_visit:=private.attendance_v2_allocation_claim_visit_evidence(o,pg_catalog.clock_timestamp());
 if latest_visit is distinct from first_visit then return null;end if;
 return pg_catalog.jsonb_build_object('scope',first_visit->'scope','actualPin',first_visit->'actual'->'sourcePin',
   'reportRef',first_visit->'reportRef','masterVersion',master->'masterVersion','item',item,'sourceId',o.source_id,
   'sourceFingerprint',o.source_fingerprint,'occurrenceId',o.occurrence_id,'claimId',o.economic_claim_id,
   'independentBasisId',o.independent_basis_id,'policyBasisId',o.policy_basis_id);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end$$;

-- Scope correctness is independent of a caller's ability to see the claim.
-- The #330 nonpayroll binding gives purpose-specific actor authorization;
-- the #231 payroll binding proves the actual contract/master separately.
create function private.attendance_v2_allocation_claim_basis(o private.attendance_v2_allocation_claim_offers,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare b private.attendance_v2_privilege_bindings%rowtype; pb private.attendance_v2_privilege_bindings%rowtype;

begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed'
  or o.work_date is null or o.work_date not between date '1000-01-01' and date '9999-11-30'
  or o.work_date>=(p_at at time zone 'Asia/Tokyo')::date
  or o.period_from is distinct from date_trunc('month',o.work_date::timestamp)::date
  or o.period_until is distinct from (o.period_from+interval '1 month')::date
  or not exists(select 1 from private.attendance_v2_office_controls c
   where (c.organization_id,c.state_version,c.mode)=(o.organization_id,o.mode_version,'formal'))
 then return null;end if;
 select x.* into strict b from private.attendance_v2_privilege_bindings x
  where (x.version,x.organization_id,x.employer_id,x.office_id,x.staff_id,x.binding_kind,x.assignment_version,x.employment_version)=
   (o.worker_binding,o.organization_id,o.employer_id,o.office_id,o.worker_id,'worker',o.assignment_version,o.employment_version)
  and x.payroll_version is null and x.valid_from<=o.work_date and x.valid_until>o.work_date;
 select x.* into strict pb from private.attendance_v2_privilege_bindings x
  where (x.version,x.organization_id,x.employer_id,x.office_id,x.staff_id,x.binding_kind,x.assignment_version,x.employment_version,x.payroll_version)=
   (o.payroll_binding,o.organization_id,o.employer_id,o.office_id,o.worker_id,'worker',o.assignment_version,o.employment_version,o.payroll_version)
  and x.valid_from<=o.period_from and x.valid_until>=o.period_until;
 if private.attendance_v2_independent_worker_binding_current(b.version,p_at) is distinct from true
  or private.attendance_v2_privilege_binding_is_current(pb.version,p_at) is distinct from true then return null;end if;
 return private.attendance_v2_allocation_claim_source_and_master(o,p_at);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end$$;

-- Protected grants are verified without impersonating the employee or
-- reviewer. Use the same canonical/provenance/issuer boundary as 391 and 401.
create function private.attendance_v2_allocation_claim_grant(o private.attendance_v2_allocation_claim_offers,
 p_operation text,p_grant bigint,p_at timestamptz)
returns private.attendance_v2_privilege_events language plpgsql volatile security invoker set search_path='' as $$
declare g private.attendance_v2_privilege_events%rowtype;issuer private.attendance_v2_privilege_events%rowtype;rel text;
begin
 rel:=case when p_operation in ('payroll-allocation-submit-own','payroll-allocation-view-own') then 'own'
   when p_operation in ('payroll-allocation-confirm','payroll-allocation-read') then 'other' end;
 if rel is null or private.attendance_v2_privilege_use_kind(p_operation,rel) is distinct from true
   or private.attendance_v2_q11_binding_for_purpose(o.worker_binding,p_operation,p_at) is distinct from true then return null;end if;
 g:=private.attendance_v2_privilege_current_event(p_grant,p_at);
 if g.version is null or g.version is distinct from p_grant or g.kind is distinct from 'grant'
   or (g.organization_id,g.employer_id,g.binding_version,g.mode_version,g.operation,g.relation,g.subject_person_id) is distinct from
    (o.organization_id,o.employer_id,o.worker_binding,o.mode_version,p_operation,rel,o.subject_person_id)
   or (g.holder_person_id=o.subject_person_id) is distinct from (rel='own')
   or (g.holder_actor_id=o.subject_actor_id) is distinct from (rel='own')
   or g.scope_from>o.work_date or g.scope_until<=o.work_date
   or private.attendance_v2_ordinary_grant_provenance(g.version,p_at) is distinct from true
   or private.attendance_v2_privilege_actor_is_current(g.employer_id,g.holder_staff_id,g.holder_actor_id,g.holder_person_id,
     g.holder_account_version,g.holder_authority_version,g.holder_incident_version,p_at) is distinct from true
   or private.attendance_v2_ordinary_active_member(o.organization_id,g.holder_actor_id,p_at) is distinct from true
   or private.attendance_v2_ordinary_active_member(o.organization_id,o.subject_actor_id,p_at) is distinct from true
   or (select count(*) from private.attendance_v2_privilege_events e where
     (e.organization_id,e.employer_id,e.binding_version,e.holder_actor_id,e.operation,e.relation)=(o.organization_id,o.employer_id,o.worker_binding,g.holder_actor_id,p_operation,rel)
     and e.scope_from<=o.work_date and e.scope_until>o.work_date
     and (private.attendance_v2_privilege_current_event(e.version,p_at)).version=e.version)<>1 then return null;end if;
 issuer:=private.attendance_v2_privilege_current_event(g.basis_version,p_at);
 if issuer.version is null or issuer.kind is distinct from 'responsible'
  or (issuer.organization_id,issuer.employer_id,issuer.holder_person_id) is distinct from (o.organization_id,o.employer_id,g.issued_by_person_id)
  or (private.attendance_v2_office_grant_issuer(o.organization_id,o.office_id,issuer.holder_actor_id,p_at)).version is distinct from g.basis_version
  or private.attendance_v2_ordinary_active_member(o.organization_id,issuer.holder_actor_id,p_at) is distinct from true then return null;end if;
 return g;
exception when data_exception or serialization_failure or deadlock_detected then return null;
end$$;

-- Corrected or superseding offers retain the root's canonical economic
-- reservation, exact contract/item/occurrence/report and all predecessor rows.
create function private.attendance_v2_allocation_claim_available(o private.attendance_v2_allocation_claim_offers)
returns boolean language sql stable security invoker set search_path='' as $$
 select case when o.previous_id is null then not exists(select 1 from private.attendance_v2_allocation_claim_offers v
    where v.previous_id is null and ( (v.employer_id,v.economic_claim_id)=(o.employer_id,o.economic_claim_id)
      or (v.employer_id,v.worker_id,v.occurrence_id,v.economic_key)=(o.employer_id,o.worker_id,o.occurrence_id,o.economic_key)
      or (v.employer_id,v.worker_id,v.report_id,v.economic_key)=(o.employer_id,o.worker_id,o.report_id,o.economic_key)
      or (v.employer_id,v.worker_id,v.occurrence_id,v.item_id)=(o.employer_id,o.worker_id,o.occurrence_id,o.item_id)
      or (v.employer_id,v.worker_id,v.report_id,v.item_id)=(o.employer_id,o.worker_id,o.report_id,o.item_id)))
  else exists(select 1 from private.attendance_v2_allocation_claim_offers v where v.offer_id=o.previous_id
    and (v.organization_id,v.employer_id,v.office_id,v.worker_id,v.subject_person_id,v.contract_id,v.work_date,v.occurrence_id,v.item_id,v.economic_key,v.economic_claim_id,v.report_id)
    =(o.organization_id,o.employer_id,o.office_id,o.worker_id,o.subject_person_id,o.contract_id,o.work_date,o.occurrence_id,o.item_id,o.economic_key,o.economic_claim_id,o.report_id)
    and not exists(select 1 from private.attendance_v2_allocation_claim_offers n where n.previous_id=v.offer_id)) end
$$;

-- Protected admission only, no public/worker invocation. The custodian
-- supplies independently examined occurrence/economic identity and original
-- material references; never invent IDs from number of reports or default cost.
create function private.admit_attendance_v2_allocation_claim(
 p_worker_binding bigint,p_payroll_binding bigint,p_work_date date,p_master uuid,p_item uuid,p_report uuid,
 p_occurrence uuid,p_economic_claim uuid,p_source uuid,p_fingerprint text,p_policy_basis uuid,p_independent_basis uuid,
 p_previous uuid,p_submit_grant bigint,p_confirm_grant bigint,p_submit_until timestamptz)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare b private.attendance_v2_privilege_bindings%rowtype;pb private.attendance_v2_privilege_bindings%rowtype;
 o private.attendance_v2_allocation_claim_offers%rowtype;a private.attendance_v2_privilege_events%rowtype;c private.attendance_v2_privilege_events%rowtype;
 t timestamptz;master jsonb;item jsonb;scope_pin jsonb;basis jsonb;g_mode bigint;v_id uuid;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed'
  or p_work_date is null or p_work_date not between date '1000-01-01' and date '9999-11-30'
  or p_worker_binding is null or p_payroll_binding is null or p_master is null or p_item is null or p_report is null
  or p_occurrence is null or p_economic_claim is null or p_source is null or p_fingerprint is null or p_fingerprint!~'^[a-f0-9]{64}$'
  or p_policy_basis is null or p_independent_basis is null or p_source in (p_policy_basis,p_independent_basis) or p_policy_basis=p_independent_basis
  or p_submit_grant is null or p_confirm_grant is null or p_submit_until is null or not pg_catalog.isfinite(p_submit_until)
 then return null;end if;
 select x.* into strict b from private.attendance_v2_privilege_bindings x where x.version=p_worker_binding and x.payroll_version is null and x.binding_kind='worker';
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=b.employer_id for update;
 if not found then return null;end if;
 select x.state_version into strict g_mode from private.attendance_v2_office_controls x where x.organization_id=b.organization_id and x.mode='formal' for share;
 t:=pg_catalog.clock_timestamp();
 if p_work_date>=(t at time zone 'Asia/Tokyo')::date or p_submit_until<=t or p_submit_until>t+interval '30 minutes'
  or private.attendance_v2_independent_worker_binding_current(b.version,t) is distinct from true then return null;end if;
 select x.* into strict pb from private.attendance_v2_privilege_bindings x where
   (x.version,x.organization_id,x.employer_id,x.office_id,x.staff_id,x.assignment_version,x.employment_version,x.binding_kind)=
   (p_payroll_binding,b.organization_id,b.employer_id,b.office_id,b.staff_id,b.assignment_version,b.employment_version,'worker') and x.payroll_version is not null;
 o.organization_id:=b.organization_id;o.employer_id:=b.employer_id;o.office_id:=b.office_id;o.worker_id:=b.staff_id;
 o.worker_binding:=b.version;o.payroll_binding:=pb.version;o.assignment_version:=b.assignment_version;o.employment_version:=b.employment_version;
 o.payroll_version:=pb.payroll_version;o.mode_version:=g_mode;o.work_date:=p_work_date;
 o.period_from:=date_trunc('month',p_work_date::timestamp)::date;o.period_until:=(o.period_from+interval '1 month')::date;
 select r.entity_id into strict o.contract_id from private.attendance_v2_identity_revisions r
  where (r.version,r.employer_id,r.staff_id,r.kind)=(o.payroll_version,o.employer_id,o.worker_id,'payroll');
 scope_pin:=private.attendance_v2_approved_actual_day_scope(o.organization_id,o.employer_id,o.office_id,o.worker_id,o.assignment_version,o.employment_version,o.work_date,o.mode_version,t);
 if scope_pin is null then return null;end if;
 o.subject_actor_id:=(scope_pin->>'actor')::uuid;o.subject_person_id:=(scope_pin->>'person')::uuid;
 master:=private.resolve_attendance_v2_payroll_item_master(o.organization_id,o.employer_id,o.office_id,o.worker_id,o.payroll_binding,o.payroll_version,o.contract_id,o.period_from,o.period_until,p_master);
 if master is null then return null;end if;
 select v into strict item from jsonb_array_elements(master->'items') q(v) where v->>'itemId'=p_item::text;
 o.master_selection:=p_master;o.item_id:=p_item;o.economic_key:=(item->>'economicKey')::uuid;
 o.item_kind:=item->>'kind';o.valuation_unit:=item->>'valuationUnit';o.item_label:=item->>'label';
 o.occurrence_id:=p_occurrence;o.economic_claim_id:=p_economic_claim;o.report_id:=p_report;
 o.source_id:=p_source;o.source_fingerprint:=p_fingerprint;o.policy_basis_id:=p_policy_basis;o.independent_basis_id:=p_independent_basis;
 o.previous_id:=p_previous;o.submit_grant:=p_submit_grant;o.confirm_grant:=p_confirm_grant;
 basis:=private.attendance_v2_allocation_claim_basis(o,t);
 if basis is null or private.attendance_v2_allocation_claim_available(o) is distinct from true then return null;end if;
 o.basis_pin:=private.attendance_v2_month_close_hash(basis);
 a:=private.attendance_v2_allocation_claim_grant(o,'payroll-allocation-submit-own',p_submit_grant,t);
 c:=private.attendance_v2_allocation_claim_grant(o,'payroll-allocation-confirm',p_confirm_grant,t);
 if a.version is null or c.version is null or (a.holder_actor_id,a.holder_person_id) is distinct from (o.subject_actor_id,o.subject_person_id)
  or a.holder_actor_id=c.holder_actor_id or a.holder_person_id=c.holder_person_id then return null;end if;
 t:=pg_catalog.clock_timestamp();
 if p_submit_until<=t or private.attendance_v2_allocation_claim_basis(o,t) is distinct from basis then return null;end if;
 t:=pg_catalog.clock_timestamp();
 if private.attendance_v2_allocation_claim_grant(o,'payroll-allocation-submit-own',p_submit_grant,t) is distinct from a
   or private.attendance_v2_allocation_claim_grant(o,'payroll-allocation-confirm',p_confirm_grant,pg_catalog.clock_timestamp()) is distinct from c
   or p_submit_until<=pg_catalog.clock_timestamp() then return null;end if;
 insert into private.attendance_v2_allocation_claim_offers(previous_id,organization_id,employer_id,office_id,worker_id,subject_person_id,subject_actor_id,
  worker_binding,payroll_binding,assignment_version,employment_version,payroll_version,contract_id,mode_version,work_date,period_from,period_until,
  master_selection,item_id,economic_key,occurrence_id,economic_claim_id,report_id,source_id,source_fingerprint,policy_basis_id,independent_basis_id,basis_pin,
  item_kind,valuation_unit,item_label,submit_grant,confirm_grant,confirmer_actor_id,confirmer_person_id,recorded_at,submit_until)
 values(o.previous_id,o.organization_id,o.employer_id,o.office_id,o.worker_id,o.subject_person_id,o.subject_actor_id,
  o.worker_binding,o.payroll_binding,o.assignment_version,o.employment_version,o.payroll_version,o.contract_id,o.mode_version,o.work_date,o.period_from,o.period_until,
  o.master_selection,o.item_id,o.economic_key,o.occurrence_id,o.economic_claim_id,o.report_id,o.source_id,o.source_fingerprint,o.policy_basis_id,o.independent_basis_id,o.basis_pin,
  o.item_kind,o.valuation_unit,o.item_label,o.submit_grant,o.confirm_grant,c.holder_actor_id,c.holder_person_id,t,p_submit_until) returning offer_id into v_id;
 insert into private.attendance_v2_allocation_claim_materials values(p_source,v_id,'source'),(p_policy_basis,v_id,'policy'),(p_independent_basis,v_id,'independent');
 -- Trusted protected custody operation: do not impersonate the subject.
 insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome)
 values(o.organization_id,'attendance_v2.allocation-claim.admitted','attendance_v2_allocation_claim',v_id::text,p_source::text,'success');
 return v_id;
exception when data_exception or integrity_constraint_violation or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end$$;

create function private.withdraw_attendance_v2_allocation_claim(p_org uuid,p_offer uuid,p_evidence uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_allocation_claim_offers%rowtype;
begin
 if pg_catalog.current_setting('transaction_isolation')<>'read committed' or p_evidence is null then return false;end if;
 select x.* into strict o from private.attendance_v2_allocation_claim_offers x where (x.organization_id,x.offer_id)=(p_org,p_offer);
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=o.employer_id for update;
 if not found then return false;end if;
 insert into private.attendance_v2_allocation_claim_materials values(p_evidence,o.offer_id,'withdrawal');
 insert into private.attendance_v2_allocation_claim_withdrawals values(o.offer_id,p_evidence,pg_catalog.clock_timestamp());
 insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome)
 values(o.organization_id,'attendance_v2.allocation-claim.withdrawn','attendance_v2_allocation_claim',o.offer_id::text,p_evidence::text,'success');
 return true;
exception when data_exception or integrity_constraint_violation or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return false;
end$$;

-- No unauthenticated/public/normal browser execution of helpers, protected
-- source admission, or withdrawal. Only dedicated public transitions in 451.
revoke all on function private.attendance_v2_allocation_operand(text,text),
 private.attendance_v2_allocation_claim_visit_evidence(private.attendance_v2_allocation_claim_offers,timestamptz),
 private.attendance_v2_allocation_claim_source_and_master(private.attendance_v2_allocation_claim_offers,timestamptz),
 private.attendance_v2_allocation_claim_basis(private.attendance_v2_allocation_claim_offers,timestamptz),
 private.attendance_v2_allocation_claim_grant(private.attendance_v2_allocation_claim_offers,text,bigint,timestamptz),
 private.attendance_v2_allocation_claim_available(private.attendance_v2_allocation_claim_offers),
 private.admit_attendance_v2_allocation_claim(bigint,bigint,date,uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,uuid,uuid,bigint,bigint,timestamptz),
 private.withdraw_attendance_v2_allocation_claim(uuid,uuid,uuid)
 from public,anon,authenticated,service_role,mcp_import;
