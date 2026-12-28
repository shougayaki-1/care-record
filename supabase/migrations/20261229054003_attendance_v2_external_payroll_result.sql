-- #573. Confirmed external result custody, independent of source registration.
-- Narrow first-result, ordinary/no-rounding, exact internal comparison parity.
-- No payment, transmission, automatic fallback, or alteration of old CSV.
create table private.attendance_v2_external_payroll_results (
 result_id uuid primary key default gen_random_uuid(),
 organization_id uuid not null, employer_id uuid not null, office_id uuid not null, staff_id uuid not null,
 contract_id uuid not null, period_start date not null, period_end date not null,
 value_version uuid not null references private.attendance_v2_payroll_ordinary_value_selections(selection_id),
 close_case_id uuid not null references private.attendance_v2_month_close_artifacts(case_id),
 source_selection_id uuid not null references private.attendance_v2_payroll_source_selections(selection_id),
 external_registration_id uuid not null,
 basis_pin text not null check(basis_pin~'^[a-f0-9]{64}$'),
 result_reference uuid not null unique, independent_basis_id uuid not null unique,
 fingerprint text not null unique check(fingerprint~'^[a-f0-9]{64}$'),
 worked_seconds integer not null check(worked_seconds between 0 and 2678400),
 gross_yen bigint not null check(gross_yen between 0 and 9007199254740991),
 actors uuid[] not null check(array_ndims(actors)=1 and array_lower(actors,1)=1 and cardinality(actors)=5),
 participants jsonb not null check(jsonb_typeof(participants)='array' and jsonb_array_length(participants)=5),
 review_id uuid not null unique default gen_random_uuid(), final_id uuid not null unique default gen_random_uuid(),
 release_id uuid not null unique default gen_random_uuid(),
 recorded_at timestamptz not null, expires_at timestamptz not null,
 check(result_reference<>independent_basis_id),
 check(period_end=(period_start+interval '1 month')::date and extract(day from period_start)=1),
 check(expires_at>recorded_at and expires_at<=recorded_at+interval '30 minutes')
);
create table private.attendance_v2_external_payroll_materials (
 evidence_id uuid primary key, result_id uuid not null references private.attendance_v2_external_payroll_results,
 purpose text not null check(purpose in ('result','independent','withdrawal')), unique(result_id,purpose)
);
create table private.attendance_v2_external_payroll_events (
 event_id uuid primary key default gen_random_uuid(),
 result_id uuid not null references private.attendance_v2_external_payroll_results,
 stage text not null check(stage in ('review','finalize','release','issue','retrieve')),
 actor_id uuid not null, person_id uuid not null, grant_version bigint not null, request_id uuid not null,
 evidence_pin text not null check(evidence_pin~'^[a-f0-9]{64}$'),
 snapshot jsonb check((snapshot is not null)=(stage='review') and jsonb_typeof(snapshot)='object'),
 recorded_at timestamptz not null, unique(actor_id,request_id)
);
create unique index attendance_v2_external_payroll_single_stage on private.attendance_v2_external_payroll_events(result_id,stage) where stage<>'retrieve';
create index attendance_v2_external_payroll_scope on private.attendance_v2_external_payroll_results(employer_id,contract_id,period_start);
do $$ declare t text; begin
 foreach t in array array['results','materials','events'] loop
 t:='attendance_v2_external_payroll_'||t;
 execute format('alter table private.%I enable row level security',t);
 execute format('alter table private.%I force row level security',t);
 execute format('revoke all on table private.%I from public,anon,authenticated,service_role,mcp_import',t);
 execute format('create trigger external_payroll_immutable before update or delete or truncate on private.%I for each statement execute function private.attendance_v2_privilege_immutable()',t);
 end loop;
end $$;

create function private.attendance_v2_external_payroll_reserved(p_employer uuid,p_contract uuid,p_from date,p_until date,p_self uuid)
returns boolean language sql volatile security invoker set search_path='' as $$
 select exists(select 1 from private.attendance_v2_external_payroll_results r
 where (r.employer_id,r.contract_id)=(p_employer,p_contract)
 and r.period_start<p_until and p_from<r.period_end and r.result_id is distinct from p_self
 and (exists(select 1 from private.attendance_v2_external_payroll_events e where e.result_id=r.result_id and e.stage='finalize')
 or (r.expires_at>clock_timestamp() and not exists(select 1 from private.attendance_v2_external_payroll_materials m where m.result_id=r.result_id and m.purpose='withdrawal'))))
$$;

-- Shared exclusion, including the legacy #230 path and new internal #511
-- admissions. The employer lock is common with every existing writer.
create function private.attendance_v2_guard_external_payroll_overlap()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare contract uuid; employer uuid; d1 date; d2 date;
begin
 if tg_table_name='attendance_v2_ordinary_payroll_cases' then
  select i.entity_id into contract from private.attendance_v2_identity_revisions i where (i.employer_id,i.version,i.kind)=(new.employer_id,new.payroll_version,'payroll');
  employer:=new.employer_id; d1:=new.period_start; d2:=new.period_end;
 elsif tg_table_name='attendance_v2_ordinary_payroll_offers' then
  select i.entity_id into contract from private.attendance_v2_identity_revisions i where (i.employer_id,i.version,i.kind)=(new.employer_id,new.payroll_version,'payroll');
  employer:=new.employer_id; d1:=new.period_start; d2:=(d1+interval '1 month')::date;
 elsif tg_table_name='attendance_v2_payroll_verifications' then
  contract:=new.contract_id; employer:=new.employer_id; d1:=new.period_start; d2:=new.period_end;
 elsif tg_table_name='attendance_v2_payroll_source_selections' then
  select o.employer_id,o.contract_id,o.effective_from,o.effective_until into strict employer,contract,d1,d2
   from private.attendance_v2_payroll_source_offers o where o.offer_id=new.selection_id;
 else raise check_violation;end if;
 -- Legacy rows without a canonical payroll contract are outside this new
 -- reservation namespace; do not break their existing verification path.
 if tg_table_name in ('attendance_v2_ordinary_payroll_cases','attendance_v2_ordinary_payroll_offers') and contract is null then return new;end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=employer for update;
 if not found or contract is null or private.attendance_v2_external_payroll_reserved(employer,contract,d1,d2,null)
 then raise check_violation;end if;
 -- A selected external source also blocks a legacy internal case before
 -- result custody; withdrawal cannot silently restore a fallback source.
 if tg_table_name in ('attendance_v2_ordinary_payroll_cases','attendance_v2_ordinary_payroll_offers') and exists(
  select 1 from private.attendance_v2_payroll_source_selections a
  join private.attendance_v2_payroll_source_offers o on o.offer_id=a.selection_id
  where (o.employer_id,o.contract_id)=(employer,contract) and o.effective_from<d2 and d1<o.effective_until
  and o.source_kind='external-confirmed' and not exists(select 1 from private.attendance_v2_payroll_source_selections n where n.replaces_selection_id=a.selection_id))
 then raise check_violation;end if;
 return new;
end $$;
create trigger prevent_external_payroll_overlap before insert on private.attendance_v2_ordinary_payroll_cases
 for each row execute function private.attendance_v2_guard_external_payroll_overlap();
create trigger prevent_external_payroll_overlap before insert on private.attendance_v2_ordinary_payroll_offers
 for each row execute function private.attendance_v2_guard_external_payroll_overlap();
create trigger prevent_external_payroll_overlap before insert on private.attendance_v2_payroll_verifications
 for each row execute function private.attendance_v2_guard_external_payroll_overlap();
create trigger prevent_external_payroll_overlap before insert on private.attendance_v2_payroll_source_selections
 for each row execute function private.attendance_v2_guard_external_payroll_overlap();

-- Evidence IDs already held by an external result cannot be reused in
-- any of the existing protected payroll custody ledgers. A nonblocking
-- per-material lock serializes cross-employer allocation without lock-order
-- inversions. Existing uses stay permitted when no external custody exists.
create function private.attendance_v2_guard_external_payroll_material()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare k uuid;
begin
 if tg_table_name='attendance_v2_ordinary_payroll_setup_sources' then
  if new.source_key !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return new;end if;
  k:=new.source_key::uuid;
 else k:=new.evidence_id;end if;
 if not pg_try_advisory_xact_lock(hashtextextended('external-payroll-evidence:'||k::text,0)) then raise check_violation;end if;
 if tg_table_name='attendance_v2_external_payroll_materials' then
  if not private.attendance_v2_verification_evidence_distinct(array[k])
   or exists(select 1 from private.attendance_v2_payroll_verification_materials m where m.evidence_id=k)
  then raise check_violation;end if;
 elsif exists(select 1 from private.attendance_v2_external_payroll_materials m where m.evidence_id=k)
 then raise check_violation;end if;
 return new;
end $$;
do $$ declare t text; begin
 foreach t in array array['attendance_v2_external_payroll_materials','attendance_v2_payroll_source_evidence_keys',
 'attendance_v2_payroll_item_master_evidence_keys','attendance_v2_payroll_ordinary_value_evidence_keys',
 'attendance_v2_ordinary_payroll_offer_evidence_keys','attendance_v2_ordinary_payroll_setup_sources',
 'attendance_v2_payroll_verification_materials','attendance_v2_allocation_claim_materials','attendance_v2_allocation_value_materials'] loop
 execute format('create trigger prevent_external_payroll_material_reuse before insert on private.%I for each row execute function private.attendance_v2_guard_external_payroll_material()',t);
 end loop;
end $$;

-- External result is separately supplied; comparison is only an independent
-- exact supported numerical check, never the source of the returned amount.
create function private.attendance_v2_external_payroll_comparison(p_frame jsonb,p_money jsonb,p_seconds integer,p_yen bigint)
returns boolean language plpgsql stable security invoker set search_path='' as $$
declare comparison jsonb;
begin
 if p_money->>'sourceKind' is distinct from 'external-confirmed' or p_money->>'roundingMode' is distinct from 'none'
  or p_seconds is null or p_yen is null or p_seconds<0 or p_yen<0 then return false;end if;
 comparison:=private.attendance_v2_verify_payroll_amount(p_frame,jsonb_set(p_money,'{sourceKind}','"internal"'::jsonb));
 return coalesce(comparison->'workedSeconds'=to_jsonb(p_seconds) and comparison->'grossYen'=to_jsonb(p_yen),false);
end $$;

create function private.attendance_v2_external_payroll_evidence(r private.attendance_v2_external_payroll_results)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare v private.attendance_v2_payroll_ordinary_value_offers%rowtype; evidence jsonb;
begin
 select * into strict v from private.attendance_v2_payroll_ordinary_value_offers o
  where (o.offer_id,o.organization_id,o.employer_id,o.office_id,o.staff_id,o.contract_id,o.effective_from,o.effective_until,o.close_case_id,o.source_selection_id)=
  (r.value_version,r.organization_id,r.employer_id,r.office_id,r.staff_id,r.contract_id,r.period_start,r.period_end,r.close_case_id,r.source_selection_id);
 evidence:=private.resolve_attendance_v2_payroll_ordinary_value(r.organization_id,r.employer_id,r.office_id,r.staff_id,v.binding_version,v.payroll_version,r.contract_id,r.period_start,r.period_end,r.value_version);
 if evidence->'basis'->'source'->>'sourceKind' is distinct from 'external-confirmed'
  or evidence->'basis'->'source'->>'externalRegistrationId' is distinct from r.external_registration_id::text
  or private.attendance_v2_month_close_hash(evidence) is distinct from r.basis_pin
  or private.attendance_v2_ordinary_rounding_projection(evidence->'basis'->'master','external-confirmed') is distinct from '{"roundingMode":"none"}'::jsonb
  or private.attendance_v2_external_payroll_reserved(r.employer_id,r.contract_id,r.period_start,r.period_end,r.result_id)
  or private.attendance_v2_verification_reserved(r.employer_id,r.contract_id,r.period_start,r.period_end,clock_timestamp(),null,null)
  or exists(select 1 from private.attendance_v2_ordinary_payroll_cases x join private.attendance_v2_identity_revisions i on i.version=x.payroll_version and i.kind='payroll'
    where (i.employer_id,i.entity_id)=(r.employer_id,r.contract_id) and x.period_start<r.period_end and r.period_start<x.period_end)
  or exists(select 1 from private.attendance_v2_ordinary_payroll_offers x where (x.employer_id,x.payroll_version,x.period_start)=(v.employer_id,v.payroll_version,v.effective_from)
    and x.expires_at>clock_timestamp() and not exists(select 1 from private.attendance_v2_ordinary_payroll_offer_withdrawals w where w.offer_id=x.offer_id))
 then return null; end if;
 return evidence;
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;

create function private.admit_attendance_v2_external_payroll_result(p_org uuid,p_value uuid,p_result uuid,p_basis uuid,p_fingerprint text,
 p_seconds integer,p_yen bigint,p_actors uuid[],p_expires timestamptz)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare v private.attendance_v2_payroll_ordinary_value_offers%rowtype; r private.attendance_v2_external_payroll_results%rowtype;
 evidence jsonb; parties jsonb; c private.attendance_v2_ordinary_payroll_cases%rowtype; t timestamptz;
begin
 if current_setting('transaction_isolation')<>'read committed' or p_result is null or p_basis is null or p_result=p_basis
 or p_fingerprint is null or p_fingerprint!~'^[a-f0-9]{64}$' or p_seconds is null or p_seconds not between 0 and 2678400
 or p_yen is null or p_yen not between 0 and 9007199254740991 or p_expires is null or not isfinite(p_expires) then return null;end if;
 select * into strict v from private.attendance_v2_payroll_ordinary_value_offers where (organization_id,offer_id)=(p_org,p_value);
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=v.employer_id for update;
 if not found then return null;end if;
 t:=clock_timestamp();
 if p_expires<=t or p_expires>t+interval '30 minutes' or (p_expires at time zone 'Asia/Tokyo')::date<>(t at time zone 'Asia/Tokyo')::date
 or private.attendance_v2_verification_evidence_distinct(array[p_result,p_basis]) is distinct from true
 or exists(select 1 from private.attendance_v2_payroll_ordinary_value_evidence_keys k where k.evidence_id in(p_result,p_basis))
 or exists(select 1 from private.attendance_v2_payroll_verification_materials k where k.evidence_id in(p_result,p_basis)) then return null;end if;
 evidence:=private.resolve_attendance_v2_payroll_ordinary_value(p_org,v.employer_id,v.office_id,v.staff_id,v.binding_version,v.payroll_version,v.contract_id,v.effective_from,v.effective_until,p_value);
 if evidence->'basis'->'source'->>'sourceKind' is distinct from 'external-confirmed' then return null;end if;
 c:=private.attendance_v2_verification_payroll_scope(v);
 parties:=private.attendance_v2_verification_parties(c,p_actors,t);
 if parties is null then return null;end if;
 r:=jsonb_populate_record(null::private.attendance_v2_external_payroll_results,jsonb_build_object(
 'organization_id',p_org,'employer_id',v.employer_id,'office_id',v.office_id,'staff_id',v.staff_id,'contract_id',v.contract_id,
 'period_start',v.effective_from,'period_end',v.effective_until,'value_version',p_value,'close_case_id',v.close_case_id,
 'source_selection_id',v.source_selection_id,'external_registration_id',evidence->'basis'->'source'->>'externalRegistrationId',
 'basis_pin',private.attendance_v2_month_close_hash(evidence),'actors',p_actors,'participants',parties));
 if private.attendance_v2_external_payroll_evidence(r) is distinct from evidence then return null;end if;
 insert into private.attendance_v2_external_payroll_results(organization_id,employer_id,office_id,staff_id,contract_id,period_start,period_end,value_version,close_case_id,
 source_selection_id,external_registration_id,basis_pin,result_reference,independent_basis_id,fingerprint,worked_seconds,gross_yen,actors,participants,recorded_at,expires_at)
 values(p_org,v.employer_id,v.office_id,v.staff_id,v.contract_id,v.effective_from,v.effective_until,p_value,v.close_case_id,
 v.source_selection_id,r.external_registration_id,r.basis_pin,p_result,p_basis,p_fingerprint,p_seconds,p_yen,p_actors,parties,t,p_expires)
 returning * into r;
 insert into private.attendance_v2_external_payroll_materials values(p_result,r.result_id,'result'),(p_basis,r.result_id,'independent');
 insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome,details)
 values(p_org,'attendance_v2.external-payroll.admitted','attendance_v2_external_payroll',r.result_id::text,p_result::text,'success','{"verificationOnly":true}'::jsonb);
 if clock_timestamp()>=p_expires or private.attendance_v2_external_payroll_evidence(r) is distinct from evidence
 or private.attendance_v2_verification_parties(c,p_actors,clock_timestamp()) is distinct from parties then raise check_violation;end if;
 return r.result_id;
exception when data_exception or no_data_found or too_many_rows or integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

create function private.withdraw_attendance_v2_external_payroll_result(p_org uuid,p_id uuid,p_basis uuid)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_external_payroll_results%rowtype;
begin
 if current_setting('transaction_isolation')<>'read committed' or p_basis is null then return false;end if;
 select * into strict r from private.attendance_v2_external_payroll_results where (organization_id,result_id)=(p_org,p_id);
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=r.employer_id for update;
 if not found or private.attendance_v2_verification_evidence_distinct(array[p_basis]) is distinct from true then return false;end if;
 insert into private.attendance_v2_external_payroll_materials values(p_basis,r.result_id,'withdrawal');
 insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome,details)
 values(p_org,'attendance_v2.external-payroll.withdrawn','attendance_v2_external_payroll',r.result_id::text,p_basis::text,'success','{"verificationOnly":true}'::jsonb);
 return true;
exception when data_exception or no_data_found or integrity_constraint_violation or serialization_failure or deadlock_detected then return false;
end $$;
revoke all on function private.attendance_v2_external_payroll_reserved(uuid,uuid,date,date,uuid),
 private.attendance_v2_guard_external_payroll_overlap(),
 private.attendance_v2_guard_external_payroll_material(),
 private.attendance_v2_external_payroll_comparison(jsonb,jsonb,integer,bigint),
 private.attendance_v2_external_payroll_evidence(private.attendance_v2_external_payroll_results),
 private.admit_attendance_v2_external_payroll_result(uuid,uuid,uuid,uuid,text,integer,bigint,uuid[],timestamptz),
 private.withdraw_attendance_v2_external_payroll_result(uuid,uuid,uuid)
 from public,anon,authenticated,service_role,mcp_import;
