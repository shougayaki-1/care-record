-- #301, Q40/R23. Only the explicitly selected contract policy can reach
-- the terminal operation. No existing held metadata acquires a meaning.
-- The two references identify the policy and independent evidence already
-- held in custody by #361. That ledger ensures single use and requires
-- distinct proposal and confirmation before a master can be resolved.
create or replace function private.validate_attendance_v2_payroll_item_master(p_items jsonb,p_rounding jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare item jsonb; k text; id_pattern constant text:='^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$';
 kind text; basis text; credit text; stack text; n integer;
begin
 if pg_catalog.jsonb_typeof(p_items) is distinct from 'array' or pg_catalog.jsonb_array_length(p_items) not between 1 and 100
   or pg_catalog.jsonb_typeof(p_rounding) is distinct from 'object' then return false;end if;
 if (select array_agg(key order by key) from pg_catalog.jsonb_object_keys(p_rounding) key) is distinct from
   array['amountBasisId','amountMode','amountRuleRef','stage','timeMode']::text[]
  or p_rounding->>'stage' is distinct from 'final-total' or p_rounding->>'timeMode' is distinct from 'none'
  or not coalesce(p_rounding->>'amountMode' in ('none','documented-final-held','confirmed-final-yen-ceiling'),false)
  or (p_rounding->>'amountMode'='none' and (p_rounding->'amountBasisId' is distinct from 'null'::jsonb
      or p_rounding->'amountRuleRef' is distinct from 'null'::jsonb))
  or (p_rounding->>'amountMode' in ('documented-final-held','confirmed-final-yen-ceiling') and (not coalesce((p_rounding->>'amountBasisId')~id_pattern,false)
      or not coalesce((p_rounding->>'amountRuleRef')~id_pattern,false) or p_rounding->>'amountBasisId'=p_rounding->>'amountRuleRef'))
 then return false;end if;
 for item in select value from pg_catalog.jsonb_array_elements(p_items) loop
  if pg_catalog.jsonb_typeof(item) is distinct from 'object' or
    (select array_agg(key order by key) from pg_catalog.jsonb_object_keys(item) key) is distinct from
      array['basisRef','basisTreatment','creditRef','creditTreatment','economicKey','itemId','kind','label','rateRuleRef','sourceRef','stackingGroup','stackingMode','stackingOrder','valuationUnit']::text[]
   then return false;end if;
  foreach k in array array['itemId','economicKey','basisRef','rateRuleRef','sourceRef'] loop
   if pg_catalog.jsonb_typeof(item->k) is distinct from 'string' or not coalesce((item->>k)~id_pattern,false) then return false;end if;
  end loop;
  if pg_catalog.jsonb_typeof(item->'label') is distinct from 'string'
   or char_length(item->>'label') not between 1 and 120 or item->>'label'<>pg_catalog.btrim(item->>'label')
   or item->>'label'~'[[:cntrl:]]'
   or not coalesce(item->>'valuationUnit' in ('month','day','hour','visit','shift','fixed','distance','actual-cost'),false) then return false;end if;
  kind:=item->>'kind';basis:=item->>'basisTreatment';credit:=item->>'creditTreatment';stack:=item->>'stackingMode';
  if not coalesce(kind in ('base-pay','allowance','statutory-premium','expense'),false)
    or not coalesce(basis in ('include','exclude','not-applicable'),false)
    or not coalesce(credit in ('none','eligible-with-basis'),false)
    or not coalesce(stack in ('not-applicable','coexist','max-fixed','priority','ordered-multiply'),false)
    or (kind='expense' and (basis,credit,stack) is distinct from ('not-applicable','none','not-applicable'))
    or (kind<>'expense' and basis='not-applicable')
    or (kind='base-pay' and stack<>'not-applicable')
    or (kind in ('allowance','statutory-premium') and stack='not-applicable')
    or (credit='none' and item->'creditRef' is distinct from 'null'::jsonb)
    or (credit='eligible-with-basis' and (pg_catalog.jsonb_typeof(item->'creditRef') is distinct from 'string'
       or not coalesce((item->>'creditRef')~id_pattern,false))) then return false;end if;
  if stack='max-fixed' and item->>'valuationUnit'<>'fixed' then return false;end if;
  if stack in ('max-fixed','priority','ordered-multiply') then
    if pg_catalog.jsonb_typeof(item->'stackingGroup') is distinct from 'string' or not coalesce((item->>'stackingGroup')~id_pattern,false) then return false;end if;
  elsif item->'stackingGroup' is distinct from 'null'::jsonb then return false;end if;
  if stack in ('priority','ordered-multiply') then
    if pg_catalog.jsonb_typeof(item->'stackingOrder') is distinct from 'number' or not coalesce((item->>'stackingOrder')~'^[1-9][0-9]{0,2}$',false) then return false;end if;
  elsif item->'stackingOrder' is distinct from 'null'::jsonb then return false;end if;
 end loop;
 -- Same underlying economic item cannot be twice in the inventory.
 select count(*)::integer into n from pg_catalog.jsonb_array_elements(p_items);
 if (select count(distinct v->>'itemId')<>n or count(distinct v->>'economicKey')<>n or
        count(*) filter(where v->>'kind'='base-pay')=0 from pg_catalog.jsonb_array_elements(p_items) q(v)) then return false;end if;
 if exists(select 1 from pg_catalog.jsonb_array_elements(p_items) q(v) where v->>'stackingGroup' is not null
   group by v->>'stackingGroup' having count(distinct v->>'stackingMode')<>1 or
      (count(*) filter(where v->>'stackingOrder' is not null)<>count(distinct v->>'stackingOrder')))
 then return false;end if;
 return true;
exception when data_exception then return false;
end $$;
-- Binding, contract and employer are resolved from the current native identity,
-- never from a label or a browser-supplied identity. Paired dates must cover the
-- entire master effective interval. Existing setup/ordinary payroll is untouched.
create or replace function private.attendance_v2_payroll_item_master_scope(o private.attendance_v2_payroll_item_master_offers,p_at timestamptz)
returns boolean language sql volatile security invoker set search_path='' as $$
  select coalesce(private.validate_attendance_v2_payroll_item_master(o.items,o.rounding)
    and (o.rounding->>'amountMode'<>'confirmed-final-yen-ceiling' or (
      o.rounding->'amountRuleRef'=pg_catalog.to_jsonb(o.policy_basis_id)
      and o.rounding->'amountBasisId'=pg_catalog.to_jsonb(o.independent_basis_id)))
    and exists(select 1
    from private.attendance_v2_privilege_bindings b
    join private.attendance_v2_office_controls c on c.organization_id=b.organization_id
    join private.attendance_v2_identity_revisions pc on pc.version=b.payroll_version
    join private.attendance_v2_identity_revisions emp on emp.version=b.employment_version
    where (b.version,b.organization_id,b.employer_id,b.office_id,b.staff_id,b.payroll_version)=
      (o.binding_version,o.organization_id,o.employer_id,o.office_id,o.staff_id,o.payroll_version)
      and b.binding_kind='worker' and b.payroll_version is not null
      and c.mode='formal' and c.state_version=o.mode_version
      and pc.kind='payroll' and (pc.employer_id,pc.staff_id,pc.entity_id,pc.employment_contract_id)=
        (o.employer_id,o.staff_id,o.contract_id,emp.entity_id)
      and emp.kind='employment'
      and b.valid_from<=o.effective_from and b.valid_until>=o.effective_until
      and private.attendance_v2_privilege_binding_is_current(b.version,p_at)
      and private.attendance_v2_q11_binding_for_purpose(b.version,'payroll-item-master-read',p_at)
      and (select count(*) from private.attendance_v2_identity_live_revisions(o.employer_id,o.staff_id,p_at) r
        where r.version in (b.assignment_version,b.employment_version,b.payroll_version)
          and r.effective_from<=o.effective_from and (r.effective_until is null or r.effective_until>=o.effective_until))=3
      and not exists(select 1 from private.attendance_v2_identity_incident_state(
        o.employer_id,o.staff_id,o.effective_from,o.effective_until,p_at) i where i.blocked)),false);
$$;

-- This pure projection is used after resolving the authenticated master,
-- or to replay an already verified historical snapshot. It grants no access.
-- The public candidate gets only the mode and an opaque comparison value.
create function private.attendance_v2_ordinary_rounding_projection(p_master jsonb,p_source_kind text)
returns jsonb language plpgsql stable strict security invoker set search_path='' as $$
declare
  r jsonb:=p_master->'rounding';
  key_name text;
begin
  if p_source_kind not in ('internal','external-confirmed') then return null; end if;
  if r='{"timeMode":"none","stage":"final-total","amountMode":"none","amountRuleRef":null,"amountBasisId":null}'::jsonb
    then return '{"roundingMode":"none"}'::jsonb; end if;
  if p_source_kind<>'internal' or r->>'amountMode' is distinct from 'confirmed-final-yen-ceiling'
    or private.validate_attendance_v2_payroll_item_master(p_master->'items',r) is not true
    or r->'amountRuleRef' is distinct from p_master->'policyBasisId'
    or r->'amountBasisId' is distinct from p_master->'independentBasisId'
    or p_master->'sourceId' in (r->'amountRuleRef',r->'amountBasisId')
    or (p_master->>'sourceFingerprint' ~ '^[a-f0-9]{64}$') is not true
    or (p_master->>'effectiveFrom' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') is not true
    or (p_master->>'effectiveUntil' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') is not true
    or ((p_master->>'effectiveFrom')::date < (p_master->>'effectiveUntil')::date) is not true
    or not pg_catalog.isfinite((p_master->>'effectiveFrom')::date)
    or not pg_catalog.isfinite((p_master->>'effectiveUntil')::date)
    or p_master->'formalResultReady' is distinct from 'false'::jsonb
  then return null; end if;
  foreach key_name in array array['masterVersion','contractId','sourceId'] loop
    if (p_master->>key_name ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$') is not true then return null; end if;
  end loop;
  return pg_catalog.jsonb_build_object('roundingMode',r->>'amountMode',
    'roundingPin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(
      'final-total-yen-v1',p_master->'masterVersion',p_master->'contractId',p_master->'effectiveFrom',
      p_master->'effectiveUntil',p_master->'sourceId',p_master->'sourceFingerprint',r)));
exception when data_exception then return null;
end $$;
revoke all on function private.attendance_v2_ordinary_rounding_projection(jsonb,text),
  private.validate_attendance_v2_payroll_item_master(jsonb,jsonb),
  private.attendance_v2_payroll_item_master_scope(private.attendance_v2_payroll_item_master_offers,timestamptz)
  from public,anon,authenticated,service_role,mcp_import;

-- #422. Keep all before/after observations, including adjacent days.
-- Legacy money objects stay identical. Daily and hourly values stay exact.
create or replace function public.read_attendance_v2_ordinary_payroll_candidate_case(p_organization_id uuid,p_case_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare ctx jsonb; time_evidence jsonb; time_frame jsonb; src jsonb; master jsonb; evidence jsonb; money jsonb; rounding jsonb;
 source_kind text; rule_no bigint; expires timestamptz; hold text;
 binding_no bigint; payroll_no bigint; office uuid; employer uuid; worker uuid; contract uuid; d1 date; d2 date;
begin
 ctx:=private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,p_case_id);
 if ctx is null then return '{"status":"denied"}'::jsonb;end if;
 binding_no:=(ctx->>'bindingVersion')::bigint;payroll_no:=(ctx->>'payrollVersion')::bigint;
 employer:=(ctx->>'employerId')::uuid;office:=(ctx->>'officeId')::uuid;worker:=(ctx->>'staffId')::uuid;contract:=(ctx->>'contractId')::uuid;
 d1:=(ctx->>'periodStart')::date;d2:=(ctx->>'periodEndExclusive')::date;expires:=(ctx->>'expiresAt')::timestamptz;
 <<collect>>
 begin
  time_evidence:=private.attendance_v2_ordinary_calculation_frame(p_organization_id,p_case_id);
  if time_evidence is null then return '{"status":"denied"}'::jsonb;end if;
  expires:=least(expires,(time_evidence->>'expiresAt')::timestamptz);
  if time_evidence->>'status'='held' then
    hold:=case time_evidence->>'reason' when 'versions' then 'versions' when 'rule' then 'rule'
      when 'period' then 'boundary' when 'boundary' then 'boundary' else 'actual' end;
    exit collect;
  end if;
  time_frame:=time_evidence->'frame';
  if time_evidence->>'status' is distinct from 'ready' or time_frame->'caseId' is distinct from ctx->'caseId'
    or time_frame->'sealVersion' is distinct from ctx->'sealVersion' or time_frame->'periodStart' is distinct from ctx->'periodStart'
    or time_frame->'periodEndExclusive' is distinct from ctx->'periodEndExclusive'
  then hold:='versions';exit collect;end if;
  rule_no:=(time_frame->'rule'->>'ruleVersion')::bigint;
  src:=private.resolve_attendance_v2_payroll_contract_source(p_organization_id,employer,office,worker,binding_no,payroll_no,contract,d1,d2,null);
  source_kind:=src->>'sourceKind';
  if not coalesce(source_kind in ('internal','external-confirmed'),false) then hold:='source';exit collect;end if;
  master:=private.resolve_attendance_v2_payroll_item_master(p_organization_id,employer,office,worker,binding_no,payroll_no,contract,d1,d2,null);
  if master is null then hold:='master';exit collect;end if;
  rounding:=private.attendance_v2_ordinary_rounding_projection(master,source_kind);
  if rounding is null then hold:='rounding';exit collect;end if;
  evidence:=private.resolve_attendance_v2_payroll_ordinary_value(p_organization_id,employer,office,worker,binding_no,payroll_no,contract,d1,d2,null);
  if evidence is null then hold:='value';exit collect;end if;
  if evidence->'closeCaseId' is distinct from ctx->'caseId' or evidence->'closeResultVersion' is distinct from ctx->'sealVersion'
   or evidence->'ruleVersion' is distinct from to_jsonb(rule_no)
   or evidence->'sourceSelectionId' is distinct from src->'selectionId' or evidence->'masterSelectionId' is distinct from master->'masterVersion'
   or evidence->'basis'->'source' is distinct from src or evidence->'basis'->'master' is distinct from master
   or private.attendance_v2_payroll_evidence_matches_time_frame(evidence->'basis'->'closed',time_frame,
      evidence->>'sourceFamily',evidence->>'visitSealPin') is distinct from true
  then hold:='versions';exit collect;end if;
  -- Only numeric text, the exact supported category, bounded labels, and
  -- opaque stacking groups leave the native read. No wage/rule documents,
  -- employment IDs, approval basis IDs, or an external result were opened.
  money:=rounding||pg_catalog.jsonb_build_object(
   'sourceKind',source_kind,'sourceFamily',evidence->'sourceFamily','hourlyYen',evidence->'basis'->>'hourlyYen',
   'statutory',(select jsonb_agg(pg_catalog.jsonb_build_object(
      'category',c.v->'category','requiredBps',c.v->'requiredBps',
      'proposedBps',case when c.v->'proposedItemId'='null'::jsonb then to_jsonb(0) else x.v->'proposedBps' end)
      order by array_position(array['ordinary-overtime','over60','holiday','night'],c.v->>'category'))
     from jsonb_array_elements(evidence->'packet'->'legalRates') c(v)
     left join jsonb_array_elements(evidence->'packet'->'values') x(v) on x.v->'itemId'=c.v->'proposedItemId'),
   'allowances',(select coalesce(jsonb_agg(pg_catalog.jsonb_build_object(
      'label',m.v->'label','amountYen',x.v->>'amountYen','creditCategory',x.v->'creditCategory','stackingMode',m.v->'stackingMode',
      'stackingGroup',case when m.v->'stackingGroup'<>'null'::jsonb then private.attendance_v2_month_close_hash(m.v->'stackingGroup') end)
      order by x.i),'[]'::jsonb)
     from jsonb_array_elements(evidence->'packet'->'values') with ordinality x(v,i)
     join jsonb_array_elements(master->'items') m(v) on m.v->'itemId'=x.v->'itemId' and m.v->>'kind'='allowance'),
   'expenses',(select coalesce(jsonb_agg(pg_catalog.jsonb_build_object('label',m.v->'label','amountYen',x.v->>'amountYen')
      order by x.i),'[]'::jsonb)
     from jsonb_array_elements(evidence->'packet'->'values') with ordinality x(v,i)
     join jsonb_array_elements(master->'items') m(v) on m.v->'itemId'=x.v->'itemId' and m.v->>'kind'='expense'));
 end collect;
 if expires is null or pg_catalog.clock_timestamp()>=expires
   or private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,p_case_id) is distinct from ctx then return '{"status":"denied"}'::jsonb;end if;
 if hold is not null then return pg_catalog.jsonb_build_object('status','held','caseId',p_case_id,'periodStart',d1,
   'periodEndExclusive',d2,'expiresAt',expires,'reason',hold,
   'valuePin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(ctx,time_evidence,src,master,evidence,hold)));end if;
 if money is null or private.resolve_attendance_v2_payroll_ordinary_value(
    p_organization_id,employer,office,worker,binding_no,payroll_no,contract,d1,d2,(evidence->>'valueVersion')::uuid) is distinct from evidence
   or pg_catalog.clock_timestamp()>=expires then return '{"status":"denied"}'::jsonb;end if;
 -- Monetary evidence pins the closed month, not the wider calculation window.
 -- A V1 source outside that seal can change while money is resolved. Observe
 -- the complete authoritative frame again (including adjacent days), after
 -- the last monetary resolution, and deny if any evidence or authority changed.
 if private.attendance_v2_ordinary_calculation_frame(p_organization_id,p_case_id) is distinct from time_evidence
 then return '{"status":"denied"}'::jsonb;end if;
 if private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,p_case_id) is distinct from ctx
 then return '{"status":"denied"}'::jsonb;end if;
 if pg_catalog.clock_timestamp()>=expires then return '{"status":"denied"}'::jsonb;end if;
 return pg_catalog.jsonb_build_object('status','ready','expiresAt',expires,'frame',time_frame,'money',money,
   'valuePin',private.attendance_v2_month_close_hash(pg_catalog.jsonb_build_array(ctx,time_evidence,src,master,evidence,money)));
exception when no_data_found or too_many_rows or data_exception or serialization_failure or deadlock_detected then return '{"status":"denied"}'::jsonb;
end $$;
revoke all on function public.read_attendance_v2_ordinary_payroll_candidate_case(uuid,uuid)
  from public,anon,service_role,mcp_import;
grant execute on function public.read_attendance_v2_ordinary_payroll_candidate_case(uuid,uuid) to authenticated;
