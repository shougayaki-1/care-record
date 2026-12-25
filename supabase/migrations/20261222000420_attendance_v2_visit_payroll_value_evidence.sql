-- #301/#302/#455 §11: separately admitted visit-inclusive sealed-month
-- evidence for the READ-ONLY monetary candidate. The earlier protected
-- manual entry and legacy ordinary payroll line still reject visit seals.
-- No change to the existing month artifact, old result/release, CSV, award,
-- or payment. Existing monetary evidence rows retain legacy-manual semantics.
alter table private.attendance_v2_payroll_ordinary_value_offers
 add column source_family text not null default 'legacy-manual',
 add column visit_seal_pin text,
 add constraint ordinary_value_seal_family check(
   (source_family='legacy-manual' and visit_seal_pin is null)
   or (source_family='visit-included' and visit_seal_pin is not null and visit_seal_pin~'^[a-f0-9]{64}$'));

-- Only a native, current, single-scope sealed artifact may supply this input.
-- The digest includes all source/head/result pins for the entire month; a
-- new active seal, a changed visitor approval or setting, or a different
-- employee cannot reuse the old evidence. A mixed month is supported only
-- when every visit and legacy day is explicitly confirmed.
create function private.attendance_v2_visit_payroll_seal_pin(
 p_sealed jsonb,p_from date,p_until date,p_assignment bigint,p_employment bigint
) returns text language plpgsql immutable strict security invoker set search_path='' as $$
declare day_record jsonb; expected_day date:=p_from; s bigint; tagged_count integer:=0; total bigint:=0;
begin
 if not pg_catalog.isfinite(p_from) or not pg_catalog.isfinite(p_until)
  or extract(day from p_from)<>1 or p_until is distinct from (p_from+interval '1 month')::date
  or p_assignment not between 1 and 9007199254740991 or p_employment not between 1 and 9007199254740991
  or jsonb_typeof(p_sealed) is distinct from 'object'
  or p_sealed->'periodStart' is distinct from to_jsonb(p_from) or p_sealed->'periodEndExclusive' is distinct from to_jsonb(p_until)
  or jsonb_typeof(p_sealed->'resultVersion') is distinct from 'number'
  or jsonb_typeof(p_sealed->'headVersion') is distinct from 'number'
  or not coalesce(p_sealed->>'resultVersion'~'^[1-9][0-9]{0,15}$',false)
  or not coalesce(p_sealed->>'headVersion'~'^[1-9][0-9]{0,15}$',false)
  or (p_sealed->>'resultVersion')::bigint>9007199254740991 or (p_sealed->>'headVersion')::bigint>9007199254740991
  or jsonb_typeof(p_sealed->'modeVersion') is distinct from 'number'
  or not coalesce(p_sealed->>'modeVersion'~'^[1-9][0-9]{0,15}$',false)
  or (p_sealed->>'modeVersion')::bigint>9007199254740991
  or jsonb_typeof(p_sealed->'confirmedWorkedSeconds') is distinct from 'number'
  or not coalesce(p_sealed->>'confirmedWorkedSeconds'~'^(0|[1-9][0-9]{0,6})$',false)
  or jsonb_typeof(p_sealed->'days') is distinct from 'array'
  or jsonb_array_length(p_sealed->'days')<>p_until-p_from then return null;end if;
 for day_record in select x.v from jsonb_array_elements(p_sealed->'days') with ordinality x(v,i) order by x.i loop
  if jsonb_typeof(day_record) is distinct from 'object'
    or day_record->'day' is distinct from to_jsonb(expected_day)
    or day_record->'assignmentVersion' is distinct from to_jsonb(p_assignment)
    or day_record->'employmentVersion' is distinct from to_jsonb(p_employment)
    or jsonb_typeof(day_record->'confirmedWorkedSeconds') is distinct from 'number'
    or not coalesce(day_record->>'confirmedWorkedSeconds'~'^(0|[1-9][0-9]{0,4})$',false)
    or not coalesce(day_record->>'state' in ('work','confirmed-nonwork'),false)
    or jsonb_typeof(day_record->'approvedRevision') is distinct from 'number'
    or not coalesce(day_record->>'approvedRevision'~'^[1-9][0-9]{0,15}$',false)
    or (day_record->>'approvedRevision')::bigint>9007199254740991
    or jsonb_typeof(day_record->'settingRevision') is distinct from 'number'
    or jsonb_typeof(day_record->'settingHeadVersion') is distinct from 'number'
    or not coalesce(day_record->>'settingRevision'~'^[1-9][0-9]{0,15}$',false)
    or not coalesce(day_record->>'settingHeadVersion'~'^[1-9][0-9]{0,15}$',false)
    or (day_record->>'settingRevision')::bigint>9007199254740991
    or (day_record->>'settingHeadVersion')::bigint>9007199254740991
  then return null;end if;
  s:=(day_record->>'confirmedWorkedSeconds')::bigint;
  if (day_record->>'state'='work' and s not between 1 and 86400)
   or (day_record->>'state'='confirmed-nonwork' and s<>0) then return null;end if;
  if day_record ? 'sourceKind' then
   if day_record->>'sourceKind' is distinct from 'visit-duty'
    or not coalesce(day_record->>'sourcePin'~'^[a-f0-9]{64}$',false)
    or jsonb_typeof(day_record->'sourceRevision') is distinct from 'number'
    or not coalesce(day_record->>'sourceRevision'~'^[1-9][0-9]{0,15}$',false)
    or (day_record->>'sourceRevision')::bigint>9007199254740991
    or (day_record->>'state'='work' and day_record ? 'nonworkKind')
    or (day_record->>'state'='confirmed-nonwork' and day_record->>'nonworkKind' is distinct from 'confirmed-visit-duty-no-work')
   then return null;end if;
   tagged_count:=tagged_count+1;
  elsif (day_record->>'state'='confirmed-nonwork' and not coalesce(day_record->>'nonworkKind' in ('confirmed-holiday','confirmed-no-work'),false))
   or (day_record->>'state'='work' and (jsonb_typeof(day_record->'sourceRevision') is distinct from 'number'
     or not coalesce(day_record->>'sourceRevision'~'^[1-9][0-9]{0,15}$',false)
     or (day_record->>'sourceRevision')::bigint>9007199254740991))
  then return null;end if;
  total:=total+s;expected_day:=expected_day+1;
 end loop;
 if expected_day<>p_until or tagged_count=0 or total is distinct from (p_sealed->>'confirmedWorkedSeconds')::bigint then return null;end if;
 return private.attendance_v2_month_close_hash(p_sealed);
exception when data_exception then return null;
end $$;

create or replace function private.attendance_v2_payroll_ordinary_value_basis(o private.attendance_v2_payroll_ordinary_value_offers,p_at timestamptz)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare rate private.attendance_v2_ordinary_payroll_rates%rowtype; b private.attendance_v2_privilege_bindings%rowtype;
 a private.attendance_v2_month_close_artifacts%rowtype; source jsonb; master jsonb; closed jsonb; rule jsonb;
begin
 if o.effective_from is null or extract(day from o.effective_from)<>1
  or o.effective_until is distinct from (o.effective_from+interval '1 month')::date
  or o.effective_until>(p_at at time zone 'Asia/Tokyo')::date then return null;end if;
 select * into strict b from private.attendance_v2_privilege_bindings x where x.version=o.binding_version
  and (x.organization_id,x.employer_id,x.office_id,x.staff_id,x.payroll_version,x.binding_kind)=
   (o.organization_id,o.employer_id,o.office_id,o.staff_id,o.payroll_version,'worker');
 if not private.attendance_v2_q11_binding_for_purpose(b.version,'payroll-ordinary-value-read',p_at) then return null;end if;
 select r.* into strict rate from private.attendance_v2_ordinary_payroll_rates r
  where (r.organization_id,r.employer_id,r.office_id,r.staff_id)=(o.organization_id,o.employer_id,o.office_id,o.staff_id)
   and r.effective_from<o.effective_until and o.effective_from<r.effective_until
   and not exists(select 1 from private.attendance_v2_ordinary_payroll_rates n where n.replaces_version=r.version);
 if (rate.version,rate.assignment_version,rate.employment_version,rate.payroll_version) is distinct from
    (o.rate_version,b.assignment_version,b.employment_version,b.payroll_version)
  or rate.effective_from>o.effective_from or rate.effective_until<o.effective_until
  or not exists(select 1 from private.attendance_v2_ordinary_payroll_setup_receipts r
    where (r.binding_version,r.payroll_version,r.rate_version)=(b.version,b.payroll_version,rate.version))
 then return null;end if;
 -- Existing ordinary payroll history may need separate correction/revision.
 -- This first candidate path never makes an alternative gross case for it.
 if exists(select 1 from private.attendance_v2_ordinary_payroll_cases c where
  (c.organization_id,c.employer_id,c.office_id,c.staff_id)=(o.organization_id,o.employer_id,o.office_id,o.staff_id)
  and c.period_start<o.effective_until and o.effective_from<c.period_end) then return null;end if;
 select x.* into strict a from private.attendance_v2_month_close_artifacts x where
  (x.case_id,x.result_version,x.organization_id,x.employer_id,x.office_id,x.worker_id,x.mode_version,x.period_start,x.period_end_exclusive)=
  (o.close_case_id,o.close_result_version,o.organization_id,o.employer_id,o.office_id,o.staff_id,o.mode_version,o.effective_from,o.effective_until);
 if not exists(select 1 from private.attendance_v2_month_close_cases c join private.attendance_v2_privilege_bindings y on y.version=c.binding_version
  join private.attendance_v2_close_heads h on
   (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.active_result_version,h.head_version,h.state)=
   (a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version,a.head_version,'finalized')
  where c.case_id=a.case_id and (y.assignment_version,y.employment_version)=(b.assignment_version,b.employment_version)) then return null;end if;
 closed:=private.read_attendance_v2_confirmed_month_artifact(o.organization_id,o.employer_id,o.office_id,o.staff_id,o.effective_from,o.close_result_version);
 if o.source_family='legacy-manual' and o.visit_seal_pin is null then
  -- Preserve the prior 401 manual-only decision, even after visit close.
  if closed is null or jsonb_typeof(closed->'days') is distinct from 'array'
   or jsonb_array_length(closed->'days')<>o.effective_until-o.effective_from
   or exists(select 1 from jsonb_array_elements(closed->'days') x(v)
    where jsonb_typeof(x.v) is distinct from 'object' or x.v ? 'sourceKind'
      or not coalesce(x.v->>'state' in ('work','confirmed-nonwork'),false)
      or (x.v->>'state'='confirmed-nonwork' and not coalesce(x.v->>'nonworkKind' in ('confirmed-holiday','confirmed-no-work'),false)))
  then return null;end if;
 elsif o.source_family='visit-included' and o.visit_seal_pin is not null then
  if private.attendance_v2_visit_payroll_seal_pin(closed,o.effective_from,o.effective_until,b.assignment_version,b.employment_version)
    is distinct from o.visit_seal_pin then return null;end if;
 else return null;end if;
 source:=private.resolve_attendance_v2_payroll_contract_source(o.organization_id,o.employer_id,o.office_id,o.staff_id,o.binding_version,o.payroll_version,
  o.contract_id,o.effective_from,o.effective_until,o.source_selection_id);
 master:=private.resolve_attendance_v2_payroll_item_master(o.organization_id,o.employer_id,o.office_id,o.staff_id,o.binding_version,o.payroll_version,
  o.contract_id,o.effective_from,o.effective_until,o.master_selection_id);
 rule:=private.resolve_attendance_v2_ordinary_rule_version(o.organization_id,o.employer_id,o.office_id,o.staff_id,b.assignment_version,b.employment_version,
  o.effective_from,o.effective_until,o.mode_version,o.rule_version);
 if source is null or master is null or rule->>'status' is distinct from 'resolved' or rule->>'regime' is distinct from 'ordinary'
  or not private.validate_attendance_v2_payroll_ordinary_value(o.packet,master->'items',rate.source_id) then return null;end if;
 return jsonb_build_object('source',source,'master',master,'closed',closed,'rule',rule,
  'hourlyYen',rate.hourly_yen,'rateVersion',rate.version,'rateSourceId',rate.source_id);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;

create function private.admit_attendance_v2_payroll_value_offer_for_family(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_binding bigint,p_payroll bigint,p_contract uuid,
 p_mode bigint,p_from date,p_until date,p_close_case uuid,p_close_result bigint,p_rate bigint,p_rule bigint,p_source_selection uuid,p_master_selection uuid,
 p_packet jsonb,p_source uuid,p_fingerprint text,p_basis uuid,p_policy_basis uuid,
 p_previous uuid,p_propose_grant bigint,p_confirm_grant bigint,p_expires timestamptz,p_family text)
returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare o private.attendance_v2_payroll_ordinary_value_offers%rowtype; a private.attendance_v2_privilege_events%rowtype;
 b private.attendance_v2_privilege_events%rowtype; t timestamptz; result uuid; seal_pin text;
 binding private.attendance_v2_privilege_bindings%rowtype; closed jsonb;
begin
 if p_family not in ('legacy-manual','visit-included') or p_family is null
   or pg_catalog.current_setting('transaction_isolation')<>'read committed'
   or p_org is null or p_employer is null or p_office is null or p_worker is null or p_binding is null or p_payroll is null or p_contract is null
   or p_mode is null or p_from is null or p_until is null or not pg_catalog.isfinite(p_from) or not pg_catalog.isfinite(p_until) or p_from>=p_until
   or p_close_case is null or p_close_result is null or p_rate is null or p_rule is null or p_source_selection is null or p_master_selection is null
   or p_packet is null or p_source is null or p_basis is null or p_policy_basis is null or p_fingerprint is null
   or p_fingerprint!~'^[a-f0-9]{64}$' or p_source=p_basis or p_policy_basis in (p_source,p_basis)
   or p_propose_grant is null or p_confirm_grant is null or p_expires is null then return null; end if;
 perform 1 from private.attendance_v2_identity_employers e where e.employer_id=p_employer for update;
 if not found then return null; end if;
 perform 1 from private.attendance_v2_office_controls c where c.organization_id=p_org for share;
 if not found then return null;end if;
 t:=pg_catalog.clock_timestamp();
 if p_until>(t at time zone 'Asia/Tokyo')::date or p_expires<=t or p_expires>t+interval '30 minutes' then return null; end if;
 if p_family='visit-included' then
   select r.* into strict binding from private.attendance_v2_privilege_bindings r
    where (r.version,r.organization_id,r.employer_id,r.office_id,r.staff_id,r.payroll_version,r.binding_kind)=
      (p_binding,p_org,p_employer,p_office,p_worker,p_payroll,'worker');
   closed:=private.read_attendance_v2_confirmed_month_artifact(p_org,p_employer,p_office,p_worker,p_from,p_close_result);
   seal_pin:=private.attendance_v2_visit_payroll_seal_pin(closed,p_from,p_until,binding.assignment_version,binding.employment_version);
   if seal_pin is null then return null;end if;
 end if;
 o:=pg_catalog.jsonb_populate_record(null::private.attendance_v2_payroll_ordinary_value_offers,pg_catalog.jsonb_build_object(
  'organization_id',p_org,'employer_id',p_employer,'office_id',p_office,'staff_id',p_worker,'binding_version',p_binding,
  'payroll_version',p_payroll,'contract_id',p_contract,'mode_version',p_mode,'effective_from',p_from,'effective_until',p_until,
  'close_case_id',p_close_case,'close_result_version',p_close_result,'rate_version',p_rate,'rule_version',p_rule,
  'source_selection_id',p_source_selection,'master_selection_id',p_master_selection,'packet',p_packet,
  'source_id',p_source,'source_fingerprint',p_fingerprint,'independent_basis_id',p_basis,
  'policy_basis_id',p_policy_basis,'expected_previous',p_previous,'proposer_grant',p_propose_grant,'confirmer_grant',p_confirm_grant,
  'source_family',p_family,'visit_seal_pin',seal_pin));
 a:=private.attendance_v2_payroll_ordinary_value_grant(o,p_propose_grant,'payroll-ordinary-value-propose',t);
 b:=private.attendance_v2_payroll_ordinary_value_grant(o,p_confirm_grant,'payroll-ordinary-value-confirm',t);
 if a.version is null or b.version is null or a.holder_actor_id=b.holder_actor_id or a.holder_person_id=b.holder_person_id
   or not private.attendance_v2_payroll_ordinary_value_available(o) then return null; end if;
 t:=pg_catalog.clock_timestamp();
 if p_expires<=t or p_until>(t at time zone 'Asia/Tokyo')::date
    or private.attendance_v2_payroll_ordinary_value_grant(o,p_propose_grant,'payroll-ordinary-value-propose',t) is distinct from a
    or private.attendance_v2_payroll_ordinary_value_grant(o,p_confirm_grant,'payroll-ordinary-value-confirm',t) is distinct from b then return null;end if;
 insert into private.attendance_v2_payroll_ordinary_value_offers(organization_id,employer_id,office_id,staff_id,binding_version,payroll_version,contract_id,mode_version,
 effective_from,effective_until,close_case_id,close_result_version,rate_version,rule_version,source_selection_id,master_selection_id,packet,
 source_id,source_fingerprint,independent_basis_id,policy_basis_id,expected_previous,
 proposer_grant,confirmer_grant,proposer_actor,confirmer_actor,proposer_person,confirmer_person,recorded_at,expires_at,source_family,visit_seal_pin)
 values(p_org,p_employer,p_office,p_worker,p_binding,p_payroll,p_contract,p_mode,p_from,p_until,p_close_case,p_close_result,p_rate,p_rule,
 p_source_selection,p_master_selection,p_packet,p_source,p_fingerprint,p_basis,p_policy_basis,p_previous,
 p_propose_grant,p_confirm_grant,a.holder_actor_id,b.holder_actor_id,a.holder_person_id,b.holder_person_id,t,p_expires,p_family,seal_pin) returning offer_id into result;
 insert into private.attendance_v2_payroll_ordinary_value_evidence_keys values(p_source,result,'source'),(p_basis,result,'independent');
 insert into private.attendance_v2_payroll_ordinary_value_evidence_keys values(p_policy_basis,result,'policy'),((p_packet->>'nonworkBasisId')::uuid,result,'nonwork');
 return result;
exception when data_exception or no_data_found or too_many_rows or integrity_constraint_violation or serialization_failure or deadlock_detected then return null;
end $$;

-- Preserve the legacy private intake: it cannot acquire visit scope.
create or replace function private.admit_attendance_v2_payroll_ordinary_value_offer(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_binding bigint,p_payroll bigint,p_contract uuid,
 p_mode bigint,p_from date,p_until date,p_close_case uuid,p_close_result bigint,p_rate bigint,p_rule bigint,p_source_selection uuid,p_master_selection uuid,
 p_packet jsonb,p_source uuid,p_fingerprint text,p_basis uuid,p_policy_basis uuid,
 p_previous uuid,p_propose_grant bigint,p_confirm_grant bigint,p_expires timestamptz)
returns uuid language sql volatile security invoker set search_path='' as $$
 select private.admit_attendance_v2_payroll_value_offer_for_family(
  p_org,p_employer,p_office,p_worker,p_binding,p_payroll,p_contract,p_mode,p_from,p_until,p_close_case,p_close_result,p_rate,p_rule,p_source_selection,p_master_selection,p_packet,p_source,p_fingerprint,p_basis,p_policy_basis,p_previous,p_propose_grant,p_confirm_grant,p_expires,'legacy-manual')
$$;

-- Separate explicit protected intake; no public caller or broad role grant.
create function private.admit_attendance_v2_payroll_visit_value_offer(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_binding bigint,p_payroll bigint,p_contract uuid,
 p_mode bigint,p_from date,p_until date,p_close_case uuid,p_close_result bigint,p_rate bigint,p_rule bigint,p_source_selection uuid,p_master_selection uuid,
 p_packet jsonb,p_source uuid,p_fingerprint text,p_basis uuid,p_policy_basis uuid,
 p_previous uuid,p_propose_grant bigint,p_confirm_grant bigint,p_expires timestamptz)
returns uuid language sql volatile security invoker set search_path='' as $$
 select private.admit_attendance_v2_payroll_value_offer_for_family(
  p_org,p_employer,p_office,p_worker,p_binding,p_payroll,p_contract,p_mode,p_from,p_until,p_close_case,p_close_result,p_rate,p_rule,p_source_selection,p_master_selection,p_packet,p_source,p_fingerprint,p_basis,p_policy_basis,p_previous,p_propose_grant,p_confirm_grant,p_expires,'visit-included')
$$;

revoke all on function private.attendance_v2_visit_payroll_seal_pin(jsonb,date,date,bigint,bigint),
 private.admit_attendance_v2_payroll_value_offer_for_family(uuid,uuid,uuid,uuid,bigint,bigint,uuid,bigint,date,date,uuid,bigint,bigint,bigint,uuid,uuid,jsonb,uuid,text,uuid,uuid,uuid,bigint,bigint,timestamptz,text),
 private.admit_attendance_v2_payroll_ordinary_value_offer(uuid,uuid,uuid,uuid,bigint,bigint,uuid,bigint,date,date,uuid,bigint,bigint,bigint,uuid,uuid,jsonb,uuid,text,uuid,uuid,uuid,bigint,bigint,timestamptz),
 private.admit_attendance_v2_payroll_visit_value_offer(uuid,uuid,uuid,uuid,bigint,bigint,uuid,bigint,date,date,uuid,bigint,bigint,bigint,uuid,uuid,jsonb,uuid,text,uuid,uuid,uuid,bigint,bigint,timestamptz)
 from public,anon,authenticated,service_role,mcp_import;
