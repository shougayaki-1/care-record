-- #301 / Q39. Reconcile a single, independently confirmed #303 visit
-- allowance against every covered visit day. This is a comparison of monthly
-- components before rounding. No implied hourly conversion or statutory rate.
create function private.attendance_v2_visit_month_totals(
  p_gross jsonb, p_items jsonb, p_days jsonb, p_claims jsonb
) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  line jsonb; item jsonb; visit_item jsonb; claim jsonb; d jsonb; refs jsonb;
  scale constant numeric:=3600000000000000000000;
  amount numeric; n numeric; den numeric;
  fixed_basis numeric:=0; visit_basis numeric:=0; excluded numeric:=0; expenses numeric:=0;
  visit_count integer:=0; covered integer:=0;
begin
  if jsonb_typeof(p_gross->'lines') is distinct from 'array'
    or jsonb_typeof(p_days) is distinct from 'array' or jsonb_typeof(p_items) is distinct from 'array'
    or jsonb_typeof(p_claims) is distinct from 'array' or jsonb_array_length(p_claims) not between 1 and 256
    or exists(select from jsonb_array_elements(p_items) it where it->>'valuationUnit'='distance')
    then return null; end if;
  select it into strict visit_item from jsonb_array_elements(p_items) it where it->>'valuationUnit'='visit';
  if (visit_item->>'kind', visit_item->>'stackingMode',visit_item->>'creditTreatment',visit_item->>'basisTreatment')
    is distinct from ('allowance','coexist','none','include') then return null; end if;
  if exists(select from jsonb_array_elements(p_claims) c
      where c->>'occurrence' is null or c->>'report' is null or c->>'ref' is null)
    or exists(select from jsonb_array_elements(p_claims) c group by c->>'occurrence' having count(*)<>1)
    or exists(select from jsonb_array_elements(p_claims) c group by c->>'report' having count(*)<>1)
    or exists(select from jsonb_array_elements(p_claims) c group by c->>'ref' having count(*)<>1)
    then return null; end if;

  -- Each paid visit must have its own confirmed economic occurrence. A
  -- report, a grand total or a count is never sufficient evidence by itself.
  for d in select value from jsonb_array_elements(p_days) loop
    if d->>'state'='confirmed-nonwork' then continue; end if;
    if (d->>'sourceKind',d->>'state') is distinct from ('visit-duty','work') or d->>'sourcePin' is null
      then return null; end if;
    select distinct c->'refs' into strict refs from jsonb_array_elements(p_claims) c where c->'date'=d->'day';
    if jsonb_typeof(refs) is distinct from 'array' or jsonb_array_length(refs)=0
      or exists(select from jsonb_array_elements(refs) r group by r->>'reportId' having count(*)<>1)
      or exists(select from jsonb_array_elements(refs) r where not exists (
        select from jsonb_array_elements(p_claims) c where c->'date'=d->'day'
          and c->'actualPin'=d->'sourcePin' and c->'report'=r->'reportId'
          and c->'revision'=r->'approvalBearingRevisionId' and r->>'approvalBearingRevisionId' is not null))
      then return null; end if;
    covered:=covered+jsonb_array_length(refs);
  end loop;
  if covered<>jsonb_array_length(p_claims) then return null; end if;
  for line in select value from jsonb_array_elements(p_gross->'lines') loop
    select it into strict item from jsonb_array_elements(p_items) it
      where private.attendance_v2_month_close_hash(it->'itemId')=line->>'itemId';
    if line->'selected'='false'::jsonb and line->>'kind'='base-pay' then continue; end if;
    if line->'selected' is distinct from 'true'::jsonb or line->'kind' is distinct from item->'kind'
      or line->'unit' is distinct from item->'valuationUnit' then return null; end if;
    n:=(line#>>'{exactYen,numerator}')::numeric;
    den:=(line#>>'{exactYen,denominator}')::numeric;
    if (n>=0 and den>0 and mod(n*scale,den)=0) is not true then return null; end if;
    amount:=div(n*scale,den);
    if item=visit_item then
      if (line->>'sourceOrigin',line->>'quantityOrigin',line->>'sourceKind',line->>'quantity')
        is distinct from ('native-visit-claim','confirmed-native-visit-claim','calculated','1') then return null;end if;
      select c into strict claim from jsonb_array_elements(p_claims) c where c->'ref'=line->'sourceRef';
      if claim->'date' is distinct from line->'date'
        or private.attendance_v2_month_close_hash(claim->'revision') is distinct from line->>'sourceVersion'
        or claim->'actualPin' is distinct from line->'closedDayPin'
        or amount is distinct from private.attendance_v2_multirate_decimal(claim->>'rate')*3600
        or (line->>'rateYen')::numeric is distinct from (claim->>'rate')::numeric
        then return null; end if;
      visit_basis:=visit_basis+amount; visit_count:=visit_count+1;
    elsif line->>'kind'='expense' and item->>'basisTreatment'='not-applicable' then expenses:=expenses+amount;
    elsif item->>'basisTreatment'='exclude' then excluded:=excluded+amount;
    elsif line->>'kind' in ('base-pay','allowance') and item->>'basisTreatment'='include' then fixed_basis:=fixed_basis+amount;
    else return null; end if;
  end loop;
  if visit_count<>covered or exists(select from jsonb_array_elements(p_claims) c where
      (select count(*) from jsonb_array_elements(p_gross->'lines') l where c->'ref'=l->'sourceRef')<>1)
    or private.attendance_v2_multirate_exact(fixed_basis+visit_basis+excluded) is distinct from p_gross->'exactGross'
    or private.attendance_v2_multirate_exact(expenses) is distinct from p_gross->'exactExpenses'
    then return null; end if;
  return jsonb_build_object('visits',visit_count,'otherIncluded',private.attendance_v2_multirate_exact(fixed_basis),
    'visitIncluded',private.attendance_v2_multirate_exact(visit_basis),
    'included',private.attendance_v2_multirate_exact(fixed_basis+visit_basis),
    'excluded',private.attendance_v2_multirate_exact(excluded),'expenses',p_gross->'exactExpenses');
exception when data_exception or no_data_found or too_many_rows then return null;
end $$;
revoke all on function private.attendance_v2_visit_month_totals(jsonb,jsonb,jsonb,jsonb)
 from public,anon,authenticated,service_role,mcp_import;

-- Keep the raw report, occurrence, grant and approval-version pins private.
-- A #301 viewer has no implicit #303 line access, even to counts or sums.
create function private.attendance_v2_visit_month_snapshot(p_org uuid,p_case uuid, p_candidate jsonb)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  a private.attendance_v2_month_close_artifacts%rowtype;
  o private.attendance_v2_allocation_claim_offers%rowtype;
  master private.attendance_v2_payroll_item_master_offers%rowtype;
  line jsonb; v jsonb; evidence jsonb; totals jsonb; claims jsonb:='[]'::jsonb;
  deadline timestamptz:=(p_candidate->>'expiresAt')::timestamptz;
begin
  if p_candidate->>'status' is distinct from 'ready' or p_candidate->>'sourceKind' is distinct from 'internal'
    or p_candidate->>'caseId' is distinct from p_case::text or p_candidate->'formalPayroll' is distinct from 'false'::jsonb
    or deadline is null or deadline<=clock_timestamp() then return null;end if;
  a:=private.attendance_v2_ordinary_calculation_sealed_case(p_org,p_case);
  if a.case_id is null or a.result_version::text is distinct from p_candidate->>'closeVersion'
    or jsonb_array_length(a.days) is distinct from a.period_end_exclusive-a.period_start then return null;end if;
  select m.* into strict master from private.attendance_v2_payroll_item_master_offers m
    where (m.organization_id,m.employer_id,m.office_id,m.staff_id)=(p_org,a.employer_id,a.office_id,a.worker_id)
    and private.attendance_v2_month_close_hash(to_jsonb(m.offer_id))=p_candidate->>'masterVersion';
  for line in select l from jsonb_array_elements(p_candidate->'candidate'->'lines') l where l->>'unit'='visit'
    order by l->>'sourceRef' loop
    select x.* into strict o from private.attendance_v2_allocation_claim_offers x where
      (x.organization_id,x.employer_id,x.office_id,x.worker_id,x.period_from,x.period_until,x.master_selection,x.work_date)=
      (p_org,a.employer_id,a.office_id,a.worker_id,a.period_start,a.period_end_exclusive,master.offer_id,(line->>'date')::date)
      and x.valuation_unit='visit' and x.item_kind='allowance'
      and private.attendance_v2_month_close_hash(to_jsonb(x.offer_id))=line->>'sourceRef'
      and private.attendance_v2_month_close_hash(to_jsonb(x.item_id))=line->>'itemId';
    v:=public.read_attendance_v2_allocation_value_candidate(p_org,p_case,o.offer_id);
    if (v->>'status',v->>'method',v->>'basisTreatment',v->>'operand',v->>'claimId',v->>'closeCaseId',v->>'workDate')
      is distinct from ('ready','per-unit','include','1',o.offer_id::text,p_case::text,o.work_date::text)
      or v->>'linePin' is null or v->>'expiresAt' is null then return null; end if;
    evidence:=private.attendance_v2_allocation_claim_visit_evidence(o,clock_timestamp());
    if evidence is null then return null; end if;
    deadline:=least(deadline,(v->>'expiresAt')::timestamptz);
    claims:=claims||jsonb_build_array(jsonb_build_object(
      'date',o.work_date,'report',o.report_id,'occurrence',o.occurrence_id,'ref',line->'sourceRef',
      'rate',v->'unitYen','pin',v->'linePin','actualPin',evidence#>'{actual,sourcePin}',
      'revision',evidence#>'{reportRef,approvalBearingRevisionId}','refs',evidence#>'{meta,refs}'));
  end loop;
  totals:=private.attendance_v2_visit_month_totals(p_candidate->'candidate',master.items,a.days,claims);
  if totals is null or deadline<=clock_timestamp() then return null; end if;
  return jsonb_build_object('status','ready','caseId',p_case,'valuePin',p_candidate->'valuePin',
    'expiresAt',deadline,'closeVersion',a.result_version,'totals',totals,'formalPayroll',false,
    'comparisonPin',private.attendance_v2_month_close_hash(jsonb_build_array(p_candidate->'valuePin',claims,totals)));
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return null;
end $$;
revoke all on function private.attendance_v2_visit_month_snapshot(uuid,uuid,jsonb)
  from public,anon,authenticated,service_role,mcp_import;

create function public.read_attendance_v2_multirate_visit_basis(p_organization_id uuid,p_close_case_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  candidate jsonb; result jsonb; unavailable constant jsonb:='{"status":"held"}'::jsonb;
begin
  candidate:=public.read_attendance_v2_multirate_candidate(p_organization_id,p_close_case_id);
  if candidate->>'status' is distinct from 'ready' then return unavailable; end if;
  result:=private.attendance_v2_visit_month_snapshot(p_organization_id,p_close_case_id,candidate);
  if result is null then return unavailable; end if;
  -- Recheck both independent permissions and the source set after lookups.
  if private.attendance_v2_visit_month_snapshot(p_organization_id,p_close_case_id,candidate) is distinct from result
    or public.read_attendance_v2_multirate_candidate(p_organization_id,p_close_case_id) is distinct from candidate
    or private.attendance_v2_privilege_session_at(clock_timestamp()) is distinct from true
    or clock_timestamp()>=(result->>'expiresAt')::timestamptz then return unavailable; end if;
  return result;
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected or lock_not_available
  then return unavailable;
end $$;
revoke all on function public.read_attendance_v2_multirate_visit_basis(uuid,uuid) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_multirate_visit_basis(uuid,uuid) to authenticated;
