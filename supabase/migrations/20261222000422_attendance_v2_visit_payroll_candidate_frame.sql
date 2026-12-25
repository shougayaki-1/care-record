-- #302/#455 §11: check the current immutable visit seal again at the
-- read-only monetary candidate boundary. The common time calculator and
-- all independent time/monetary/external authority checks are unchanged.
-- Source classification never comes from a request or inferred gaps.
create function private.attendance_v2_payroll_evidence_matches_time_frame(
 p_closed jsonb,p_frame jsonb,p_family text,p_visit_pin text
) returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare d jsonb; a jsonb; n integer:=0; tagged integer:=0; work_day text;
begin
 if p_family not in ('legacy-manual','visit-included') or p_family is null
  or jsonb_typeof(p_closed) is distinct from 'object' or jsonb_typeof(p_frame) is distinct from 'object'
  or p_closed->'periodStart' is distinct from p_frame->'periodStart'
  or p_closed->'periodEndExclusive' is distinct from p_frame->'periodEndExclusive'
  or p_closed->'resultVersion' is distinct from p_frame->'sealVersion'
  or p_closed->'confirmedWorkedSeconds' is distinct from p_frame->'sealedWorkedSeconds'
  or jsonb_typeof(p_closed->'days') is distinct from 'array'
  or jsonb_array_length(p_closed->'days') not between 28 and 31
  or jsonb_typeof(p_frame->'actualDays') is distinct from 'array' then return false;end if;
 if p_family='visit-included' then
  if p_visit_pin is null or p_visit_pin!~'^[a-f0-9]{64}$'
    or private.attendance_v2_month_close_hash(p_closed) is distinct from p_visit_pin
  then return false;end if;
 elsif p_visit_pin is not null then return false;
 end if;
 for d in select x.v from jsonb_array_elements(p_closed->'days') x(v) loop
   work_day:=d->>'day';n:=n+1;
   if work_day is null or not coalesce(d->>'state' in ('work','confirmed-nonwork'),false) then return false;end if;
   select x.v into strict a from jsonb_array_elements(p_frame->'actualDays') x(v) where x.v->>'workDate'=work_day;
   if a->'workedSeconds' is distinct from d->'confirmedWorkedSeconds'
     or a->'explicitNonwork' is distinct from to_jsonb(d->>'state'='confirmed-nonwork')
   then return false;end if;
   if d ? 'sourceKind' then
     if d->>'sourceKind' is distinct from 'visit-duty'
       or a->>'sourceKind' is distinct from (case d->>'state' when 'work' then 'visit-duty' else 'visit-duty-nonwork' end)
       or d->>'sourcePin' is null or a->>'sourcePin' is distinct from d->>'sourcePin'
     then return false;end if;
     tagged:=tagged+1;
   elsif a->>'sourceKind' is distinct from (case d->>'state' when 'work' then 'manual' else 'confirmed-nonwork' end)
     then return false;
   end if;
 end loop;
 if (select count(*) from jsonb_array_elements(p_frame->'actualDays') x(v)
   where (x.v->>'workDate') >= (p_closed->>'periodStart') and (x.v->>'workDate') < (p_closed->>'periodEndExclusive'))<>n
 then return false;end if;
 return case p_family when 'legacy-manual' then tagged=0 when 'visit-included' then tagged>0 else false end;
exception when data_exception or no_data_found or too_many_rows then return false;
end $$;
revoke all on function private.attendance_v2_payroll_evidence_matches_time_frame(jsonb,jsonb,text,text)
 from public,anon,authenticated,service_role,mcp_import;

create or replace function public.read_attendance_v2_ordinary_payroll_candidate_case(p_organization_id uuid,p_case_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare ctx jsonb; time_evidence jsonb; time_frame jsonb; src jsonb; master jsonb; evidence jsonb; money jsonb;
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
  if master->'rounding'->>'amountMode' is distinct from 'none' then hold:='rounding';exit collect;end if;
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
  money:=pg_catalog.jsonb_build_object(
   'sourceKind',source_kind,'sourceFamily',evidence->'sourceFamily','hourlyYen',evidence->'basis'->>'hourlyYen','roundingMode','none',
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
