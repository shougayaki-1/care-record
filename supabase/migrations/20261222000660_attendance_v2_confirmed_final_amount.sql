-- #573 / #301 Q40. Verification only. Preserve #510's exact checks
-- before applying one confirmed rule at the monthly gross. No approval
-- or choice of rounding is accepted from a runtime role. In particular,
-- the older documented-final-held metadata is not a confirmed rule.
create or replace function private.attendance_v2_verify_payroll_amount(p_frame jsonb,p_money jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  final_ceiling boolean:=p_money->>'roundingMode'='confirmed-final-yen-ceiling';
  s jsonb; hourly bigint; base bigint; premiums bigint:=0; allowances bigint:=0; expenses bigint:=0;
  unit constant bigint:=36000000; categories constant text[]:=array['ordinary-overtime','over60','holiday','night'];
  legal constant integer[]:=array[2500,5000,3500,2500]; durations integer[];
  credits bigint[]:=array[0,0,0,0]::bigint[]; credit_index integer;
  item jsonb; rate jsonb; applied bigint; required bigint; proposed bigint; gross bigint;
  maximum bigint; chosen boolean; yen bigint; selected jsonb:='[]'::jsonb; breakdown jsonb:='[]'::jsonb;
begin
  if not coalesce(p_money->>'sourceKind'='internal'
    and p_money-array['sourceKind','sourceFamily','hourlyYen','statutory','allowances','expenses','roundingMode','roundingPin']='{}'::jsonb
    and ((p_money->>'roundingMode'='none' and not (p_money?'roundingPin')) or
      (final_ceiling and jsonb_typeof(p_money->'roundingPin')='string' and p_money->>'roundingPin'~'^[0-9a-f]{64}$'))
    and jsonb_typeof(p_money->'hourlyYen')='string'
    and p_money->>'sourceFamily' in ('legacy-manual','visit-included')
    and (p_money->>'sourceFamily'='visit-included')=exists(
      select 1 from jsonb_array_elements(p_frame->'actualDays') d(v)
      where d.v->>'workDate'>=p_frame->>'periodStart' and d.v->>'workDate'<p_frame->>'periodEndExclusive'
        and d.v->>'sourceKind' in ('visit-duty','visit-duty-nonwork'))
    and p_money->>'hourlyYen'~'^([1-9][0-9]{0,5}|1000000)$'
    and jsonb_array_length(p_money->'statutory')=4
    and jsonb_array_length(p_money->'allowances')+jsonb_array_length(p_money->'expenses')<=99,false)
  then return null; end if;
  s:=private.attendance_v2_verify_payroll_seconds(p_frame);
  if s is null then return null; end if;
  hourly:=(p_money->>'hourlyYen')::bigint;
  base:=hourly*(s->>'workedSeconds')::bigint*10000;
  durations:=array[(s->>'dailySeconds')::integer+(s->>'additionalWeeklySeconds')::integer-(s->>'over60Seconds')::integer,
    (s->>'over60Seconds')::integer,(s->>'holidaySeconds')::integer,(s->>'nightSeconds')::integer];
  for item in select a.v from jsonb_array_elements(p_money->'allowances') with ordinality a(v,i) order by a.i loop
    if not coalesce(jsonb_typeof(item->'amountYen')='string'
      and item-array['label','amountYen','creditCategory','stackingMode','stackingGroup']='{}'::jsonb
      and item->>'amountYen'~'^(0|[1-9][0-9]{0,7}|100000000)$'
      and (item->'creditCategory'='null'::jsonb or item->>'creditCategory'=any(categories)),false)
    then return null; end if;
    yen:=(item->>'amountYen')::bigint;
    if item->>'stackingMode'='coexist' and item->'stackingGroup'='null'::jsonb then
      chosen:=true;
    elsif item->>'stackingMode'='max-fixed' and item->>'stackingGroup'~'^[a-f0-9]{64}$' then
      select max((a.v->>'amountYen')::bigint) into maximum from jsonb_array_elements(p_money->'allowances') a(v)
        where a.v->'stackingGroup'=item->'stackingGroup';
      if (select count(*) from jsonb_array_elements(p_money->'allowances') a(v)
          where a.v->'stackingGroup'=item->'stackingGroup' and (a.v->>'amountYen')::bigint=maximum)<>1 then return null; end if;
      chosen:=yen=maximum;
    else return null; end if;
    selected:=selected||to_jsonb(chosen);
    if not chosen then continue; end if;
    allowances:=allowances+yen;
    credit_index:=array_position(categories,item->>'creditCategory');
    if yen>0 and credit_index is not null then
      if credits[credit_index]>0 then return null; end if;
      credits[credit_index]:=yen*unit;
    end if;
  end loop;
  for item in select e.v from jsonb_array_elements(p_money->'expenses') e(v) loop
    if not coalesce(jsonb_typeof(item->'amountYen')='string' and item-array['label','amountYen']='{}'::jsonb
      and item->>'amountYen'~'^(0|[1-9][0-9]{0,7}|100000000)$',false) then return null; end if;
    expenses:=expenses+(item->>'amountYen')::bigint;
  end loop;
  for k in 1..4 loop
    rate:=p_money->'statutory'->(k-1);
    if not coalesce(rate-array['category','requiredBps','proposedBps']='{}'::jsonb
      and jsonb_typeof(rate->'proposedBps')='number'
      and rate->>'category'=categories[k] and rate->'requiredBps'=to_jsonb(legal[k])
      and rate->>'proposedBps'~'^(0|[1-9][0-9]{0,4}|100000)$',false) then return null; end if;
    required:=hourly*durations[k]*legal[k];
    proposed:=hourly*durations[k]*(rate->>'proposedBps')::bigint;
    applied:=greatest(0,required-proposed);
    if applied>credits[k] then return null; end if;
    premiums:=premiums+proposed;
    breakdown:=breakdown||jsonb_build_array(jsonb_build_object('requiredUnits',required::text,
      'proposedUnits',proposed::text,'creditedUnits',applied::text));
  end loop;
  gross:=base+premiums+allowances*unit;
  -- All terms are nonnegative integers. Dividing whole units first
  -- avoids floating point and adding a full unit to a large numerator.
  if final_ceiling then
    return s||jsonb_build_object('version','ordinary-final-ceiling-v1','baseUnits',base::text,'statutory',breakdown,
      'selected',selected,'allowanceYen',allowances,'expenseYen',expenses,'grossUnits',gross::text,
      'roundingPin',p_money->'roundingPin','grossYen',gross/unit+case when gross%unit=0 then 0 else 1 end);
  end if;
  if gross%unit<>0 then return null; end if;
  return s||jsonb_build_object('version','ordinary-second-bps-v1','baseUnits',base::text,'statutory',breakdown,
    'selected',selected,'allowanceYen',allowances,'expenseYen',expenses,'grossYen',gross/unit);
exception when data_exception then return null;
end $$;
revoke all on function private.attendance_v2_verify_payroll_amount(jsonb,jsonb)
  from public,anon,authenticated,service_role,mcp_import;

-- Reconstruct #422's exact money projection from its archived #421 packet
-- and master. A consistent amount alone would not prove which inputs,
-- rates, allowance selection or separate expenses produced it.
create or replace function private.attendance_v2_verification_archived_money(evidence jsonb)
returns jsonb language plpgsql stable strict security invoker set search_path='' as $$
declare
  master jsonb:=evidence->'basis'->'master';
  source_kind text:=evidence->'basis'->'source'->>'sourceKind';
  projection jsonb:=private.attendance_v2_ordinary_rounding_projection(master,source_kind);
begin
  if source_kind is distinct from 'internal' or projection is null
    or evidence->'sourceSelectionId' is distinct from evidence->'basis'->'source'->'selectionId'
    or evidence->'masterSelectionId' is distinct from master->'masterVersion'
    or evidence->'rateVersion' is distinct from evidence->'basis'->'rateVersion'
    or private.validate_attendance_v2_payroll_ordinary_value(
      evidence->'packet',master->'items',(evidence->'basis'->>'rateSourceId')::uuid) is distinct from true
  then return null; end if;
  return pg_catalog.jsonb_build_object(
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
     join jsonb_array_elements(master->'items') m(v) on m.v->'itemId'=x.v->'itemId' and m.v->>'kind'='expense'))||projection;
exception when data_exception then return null;
end $$;
revoke all on function private.attendance_v2_verification_archived_money(jsonb)
  from public,anon,authenticated,service_role,mcp_import;

-- The protected #610 admission has already revalidated #640's exact
-- lineage. A rounded result must start in an explicit v2 series. Only
-- its issued descendants may use the dedicated signed-delta template.
create function private.attendance_v2_verification_ceiling_path(
  p_projection jsonb,p_template text,p_lineage jsonb,p_previous uuid
) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare
  ids uuid[];
  kind text:=p_lineage->>'kind';
  pin text:=p_projection->>'roundingPin';
begin
  if (pin~'^[a-f0-9]{64}$' and p_projection=jsonb_build_object(
      'roundingMode','confirmed-final-yen-ceiling','roundingPin',pin)
    and ((p_template='ordinary-calculation-nonpayment-v2' and kind in ('initial','replacement')
          and p_lineage->>'priorIssuanceId' is null)
      or (p_template='legacy-v1' and kind='adjustment' and p_lineage->>'priorIssuanceId' is not null))
    and (p_previous is null)=(kind='initial')) is distinct from true then return false; end if;
  if p_previous is null then return true; end if;
  ids:=private.attendance_v2_verification_ancestors(p_previous);
  if ids is null or cardinality(ids)=0 then return false; end if;
  return not exists (
    select 1 from private.attendance_v2_payroll_verifications f
    left join private.attendance_v2_payroll_verification_events b on b.verification_id=f.verification_id and b.stage='review'
    left join private.attendance_v2_payroll_verification_events i on i.verification_id=f.verification_id and i.stage='issue'
    where f.verification_id=any(ids) and (
      (f.previous_id is null and f.output_template is distinct from 'ordinary-calculation-nonpayment-v2')
      or b.snapshot->>'template' is distinct from (case when f.previous_id is null
        then 'ordinary-calculation-nonpayment-v2' else 'ordinary-adjustment-nonpayment-v1' end)
      or b.snapshot->'money'->>'roundingMode' is distinct from 'confirmed-final-yen-ceiling'
      or b.snapshot->'money'->'roundingPin' is distinct from to_jsonb(pin)
      or b.snapshot->'amount'->>'version' is distinct from 'ordinary-final-ceiling-v1'
      or b.snapshot->'amount'->'roundingPin' is distinct from to_jsonb(pin)
      or (kind='adjustment' and (i.event_id is null or i.evidence_pin is distinct from b.evidence_pin
          or (f.verification_id=p_previous and to_jsonb(i.event_id) is distinct from p_lineage->'priorIssuanceId')))
      or (kind='replacement' and i.event_id is not null)
    )
  );
end $$;
revoke all on function private.attendance_v2_verification_ceiling_path(jsonb,text,jsonb,uuid)
  from public,anon,authenticated,service_role,mcp_import;

-- Share the full #511 admission, including the same employer lock,
-- independent materials, grant pins, source and lineage rechecks.
create or replace function private.admit_attendance_v2_payroll_verification(
  p_org uuid,p_value uuid,p_previous uuid,p_actors uuid[],p_source uuid,p_independent uuid,
  p_fingerprint text,p_expires timestamptz,p_template text
) returns uuid language plpgsql volatile security invoker set search_path='' as $$
declare
  v private.attendance_v2_payroll_ordinary_value_offers%rowtype;
  c private.attendance_v2_ordinary_payroll_cases%rowtype;
  evidence jsonb; projection jsonb; lineage jsonb; participants jsonb; t timestamptz; created uuid;
begin
  if p_template is null or p_template not in ('legacy-v1','ordinary-calculation-nonpayment-v2')
    or current_setting('transaction_isolation')<>'read committed' or p_org is null or p_value is null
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
  projection:=private.attendance_v2_ordinary_rounding_projection(
    evidence->'basis'->'master',evidence->'basis'->'source'->>'sourceKind');
  if evidence->'basis'->'source'->>'sourceKind' is distinct from 'internal' or projection is null
  then return null; end if;
  c:=private.attendance_v2_verification_payroll_scope(v);
  participants:=private.attendance_v2_verification_parties(c,p_actors,clock_timestamp());
  lineage:=private.attendance_v2_verification_lineage(v,p_previous);
  if p_template='ordinary-calculation-nonpayment-v2' and
    (lineage->>'kind' in ('initial','replacement') and lineage->>'priorIssuanceId' is null) is distinct from true
  then return null; end if;
  if projection<>'{"roundingMode":"none"}'::jsonb
    and private.attendance_v2_verification_ceiling_path(projection,p_template,lineage,p_previous) is distinct from true
  then return null; end if;
  if participants is null or lineage is null or (p_previous is not null and not exists(
    select 1 from private.attendance_v2_payroll_verifications p
    where p.verification_id=p_previous and p.actors=p_actors and p.participants=private.attendance_v2_verification_parties(c,p_actors,t)))
    then return null; end if;
  insert into private.attendance_v2_payroll_verifications(organization_id,employer_id,office_id,staff_id,contract_id,
    period_start,period_end,close_case_id,value_version,basis_pin,previous_id,lineage,actors,participants,fingerprint,recorded_at,expires_at,output_template)
    values(p_org,v.employer_id,v.office_id,v.staff_id,v.contract_id,v.effective_from,v.effective_until,v.close_case_id,
      p_value,private.attendance_v2_month_close_hash(evidence),p_previous,lineage,p_actors,participants,p_fingerprint,t,p_expires,nullif(p_template,'legacy-v1'))
    returning verification_id into created;
  insert into private.attendance_v2_payroll_verification_materials(evidence_id,verification_id,purpose,recorded_at,fingerprint)
    values(p_source,created,'source',t,p_fingerprint),(p_independent,created,'independent',t,null);
  insert into public.audit_events(organization_id,action_type,resource_type,resource_id,request_id,outcome,details)
    values(p_org,'attendance_v2.payroll-verification.admitted','attendance_v2_payroll_verification',created::text,p_source::text,
      'success',jsonb_build_object('verificationOnly',true,'periodStart',v.effective_from,'kind',lineage->'kind')||
       case when p_template='legacy-v1' then '{}'::jsonb else jsonb_build_object('template',p_template) end);
  if clock_timestamp()>=p_expires or private.attendance_v2_verification_parties(c,p_actors,clock_timestamp()) is distinct from participants
    or private.resolve_attendance_v2_payroll_ordinary_value(p_org,v.employer_id,v.office_id,v.staff_id,
      v.binding_version,v.payroll_version,v.contract_id,v.effective_from,v.effective_until,p_value) is distinct from evidence
    or clock_timestamp()>=p_expires then raise check_violation; end if;
  return created;
exception when data_exception or no_data_found or too_many_rows or integrity_constraint_violation
  or serialization_failure or deadlock_detected then return null;
end $$;
revoke all on function private.admit_attendance_v2_payroll_verification(
  uuid,uuid,uuid,uuid[],uuid,uuid,text,timestamptz,text)
  from public,anon,authenticated,service_role,mcp_import;

-- Keep the #610 row and signature. Neither reround the delta nor
-- export the policy pin or the original units. #610 and #640 verify
-- the exact amount before rendering. Check its final-unit interval
-- without applying the rule again.
create or replace function private.attendance_v2_verification_output(p_snapshot jsonb,p_record uuid)
returns jsonb language plpgsql stable strict security invoker set search_path='' as $$
declare
  amount jsonb:=p_snapshot->'amount'; prior jsonb:=p_snapshot->'lineage';
  template text:=p_snapshot->>'template'; document jsonb; cells text;
  seconds integer:=(amount->>'workedSeconds')::integer; yen bigint:=(amount->>'grossYen')::bigint;
begin
  if amount ?| array['grossUnits','roundingPin'] or amount->>'version'='ordinary-final-ceiling-v1'
    or p_snapshot->'money' ? 'roundingPin' or p_snapshot->'money'->>'roundingMode'='confirmed-final-yen-ceiling'
  then
    if (template in ('ordinary-calculation-nonpayment-v2','ordinary-adjustment-nonpayment-v1')
      and amount->>'version'='ordinary-final-ceiling-v1'
      and p_snapshot->'money'->>'sourceKind'='internal'
      and p_snapshot->'money'->>'roundingMode'='confirmed-final-yen-ceiling'
      and p_snapshot->'money'->'roundingPin'=amount->'roundingPin'
      and jsonb_typeof(amount->'roundingPin')='string' and amount->>'roundingPin'~'^[a-f0-9]{64}$'
      and jsonb_typeof(amount->'grossUnits')='string' and amount->>'grossUnits'~'^(0|[1-9][0-9]{0,18})$'
      and amount->'grossYen'=to_jsonb(yen)
      and yen*36000000-(amount->>'grossUnits')::bigint between 0 and 35999999) is distinct from true
    then return null; end if;
  end if;
  if template='ordinary-calculation-nonpayment-v2' then
    document:=private.attendance_v2_verification_export_summary(p_snapshot);
    if document is null then return null; end if;
    document:=document||jsonb_build_object('recordId',p_record,'workedSeconds',seconds,'grossYen',yen);
    cells:=template||','||p_record::text||','||(document->>'sealVersion')||','||seconds::text||','||
      (document->>'overtimeSeconds')||','||yen::text;
  elsif prior->>'kind'='adjustment' then
    if template is distinct from 'ordinary-adjustment-nonpayment-v1'
      or prior->>'priorIssuanceId' is null or prior->>'priorRecordId' is null
      or (prior->>'priorRecordId')::uuid=p_record then return null; end if;
    seconds:=seconds-(prior->>'priorSeconds')::integer;
    yen:=yen-(prior->>'priorGrossYen')::bigint;
    document:=jsonb_build_object('documentKind',template,'priorRecordId',prior->'priorRecordId',
      'revisedRecordId',p_record,'workedSecondsDifference',seconds,'grossYenDifference',yen);
    cells:=template||','||(prior->>'priorRecordId')||','||p_record::text||','||seconds::text||','||yen::text;
  elsif prior->>'kind' in ('initial','replacement') then
    if template is distinct from 'ordinary-calculation-nonpayment-v1'
      or prior->>'priorIssuanceId' is not null then return null; end if;
    document:=jsonb_build_object('documentKind',template,'recordId',p_record,'workedSeconds',seconds,'grossYen',yen);
    cells:=template||','||p_record::text||','||seconds::text||','||yen::text;
  end if;
  if cells is null then return null; end if;
  return jsonb_build_object('document',document,'pin',encode(extensions.digest(cells,'sha256'),'hex'));
end $$;
revoke all on function private.attendance_v2_verification_output(jsonb,uuid)
  from public,anon,authenticated,service_role,mcp_import;
