-- #281 / #301. Bind a correction to the version seen by the operator.
-- Preserve the existing candidate, statement, event and CSV identities,
-- including those of already-finalized statements without a predecessor pin.
create or replace function private.payroll_projection(p_org uuid,p_staff uuid,p_contract uuid,p_start date,p_end date,
  p_proposed jsonb default null)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  plan jsonb;
  result jsonb:='{"status":"held"}'::jsonb;
  basis jsonb;
  seal private.attendance_period_closes;
  latest private.attendance_v2_statements;
  raw_pin text;
  facts private.payroll_period_inputs;
  basis_pin text;
  prepared jsonb;
  evaluated jsonb;
  snapshot jsonb;
  detail jsonb;
  payee uuid;
  a date;
  b date;
begin
  if private.attendance_enabled(p_org) is not true then return result||'{"reason":"paused"}';end if;
  plan:=private.payroll_plan(p_org,p_staff,p_contract,p_start,p_end);
  if plan ? 'reason' then return result||plan;end if;
  a:=(plan->>'actualStart')::date;
  b:=(plan->>'actualEnd')::date;
  result:=result||jsonb_build_object('actualStart',a,'actualEnd',b);
  -- D4. Neither a subsequent nominal month nor unrelated future days can
  -- be a dependency for this cut-off.
  if private.payroll_due(p_end,statement_timestamp()) is not true
  then return result||'{"reason":"future"}';end if;
  select * into seal from private.attendance_period_closes s
    where (s.organization_id,s.staff_id,s.period_start,s.period_end)=(p_org,p_staff,a,b)
    order by result_version desc limit 1;
  if not found then return result||'{"reason":"unsealed"}';end if;
  basis:=private.attendance_period_basis(p_org,p_staff,a,b);
  if (basis->>'status'='ready' and (basis->>'closeId')::uuid=seal.close_id and basis->>'pin'=seal.pin
    and (basis->>'resultVersion')::bigint=seal.result_version) is not true
  then return result||jsonb_build_object('reason','attendance','dependency',basis->>'reason',
    'checkDate',basis->>'checkDate');end if;
  basis_pin:=private.attendance_v2_month_close_hash(jsonb_build_array(p_org,p_staff,p_contract,p_start,p_end,
    plan,seal.close_id,seal.pin));
  select * into facts from private.payroll_period_inputs f
    where (f.organization_id,f.staff_id,f.contract_id,f.period_start)=(p_org,p_staff,p_contract,p_start)
      and not exists(select from private.payroll_period_inputs n where n.prior_id=f.input_id);
  result:=result||jsonb_build_object('basisPin',basis_pin,'previousInput',facts.input_id);
  if facts.basis_pin is distinct from basis_pin then facts:=null;end if;
  prepared:=coalesce(p_proposed,facts.facts);
  evaluated:=private.payroll_calculation(p_start,p_end,seal.result_version,plan->'parts',basis,prepared);
  result:=result||(evaluated-'detail');
  if evaluated ? 'reason' then return result;end if;
  detail:=evaluated->'detail';
  -- Unlinked workers can be calculated and finalized. A subsequent verified
  -- link must produce a new reviewable version, never transfer an immutable
  -- statement to a different recipient. It does not change expense evidence.
  payee:=private.attendance_payee(p_org,p_staff,a,b);
  snapshot:=plan||jsonb_build_object(
    'recipientPin',private.attendance_v2_month_close_hash(jsonb_build_array(payee,(
      select max(link.version) from private.attendance_account_bindings link
      where (link.organization_id,link.staff_id)=(p_org,p_staff)
        and link.user_id is not distinct from payee))),
    'detail',detail,'basisPin',basis_pin,'closeId',seal.close_id,'inputId',facts.input_id,
    'frame',jsonb_build_object('sealVersion',seal.result_version),
    'value',jsonb_build_object('closeResultVersion',seal.result_version),
    'amount',jsonb_build_object('workedSeconds',detail->'worked','grossYen',detail->'gross',
      'dailySeconds',detail->'daily','additionalWeeklySeconds',detail->'weekly','over60Seconds',detail->'over60'));

  -- Identical facts can become payable again after an intervening
  -- correction, e.g. a restored joining date. A review is valid only for
  -- the predecessor against which the operator checked that difference.
  -- Keep unmarked current statements and pending reviews intact on upgrade.
  raw_pin:=private.attendance_v2_month_close_hash(snapshot);
  select d.* into latest from private.attendance_v2_statements d
    where (d.organization_id,d.staff_id,d.contract_id,d.period_start,d.period_end)
      =(p_org,p_staff,p_contract,p_start,p_end)
    order by d.revision desc limit 1;
  if found and latest.evidence_pin<>raw_pin then
    if latest.snapshot ? 'correctionOf' and latest.snapshot-'correctionOf'=snapshot then
      -- This revision is already current. Its own predecessor stays fixed
      -- for reads, retries, publication, worker refresh and CSV issuance.
      snapshot:=snapshot||jsonb_build_object('correctionOf',latest.prior_id);
    elsif exists(
      select from private.payroll_candidates c
      join private.attendance_v2_statement_events r on r.candidate_id=c.candidate_id and r.stage='review'
      where (c.organization_id,c.staff_id,c.employer_id,c.contract_id,c.period_start,c.period_end,c.evidence_pin)
        =(p_org,p_staff,(plan->>'employerId')::uuid,p_contract,p_start,p_end,raw_pin)
        -- The original review already committed to this action key in
        -- apply_payroll_operation, including the statement shown at review.
        and r.action_pin is distinct from private.attendance_v2_month_close_hash(
          jsonb_build_array(p_org,p_staff,p_contract,p_start,p_end,'review',raw_pin,latest.statement_id))
    ) then
      snapshot:=snapshot||jsonb_build_object('correctionOf',latest.statement_id);
    end if;
  end if;
  return result||jsonb_build_object('status','ready','pin',
    case when snapshot ? 'correctionOf' then private.attendance_v2_month_close_hash(snapshot) else raw_pin end,
    'snapshot',snapshot);
exception when data_exception then return '{"status":"held","reason":"invalid"}'::jsonb;
end $$;
revoke all on function private.payroll_projection(uuid,uuid,uuid,date,date,jsonb)
  from public,anon,authenticated,service_role,mcp_import;
