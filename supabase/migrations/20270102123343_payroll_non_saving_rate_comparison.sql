-- #304: Web-only non-saving comparison for one exact confirmed hourly
-- period. Reuse canonical sealed facts and calculator. No private data or
-- amount is exposed to OAuth; no terms, candidate, input, statement or audit
-- operation is written. Existing Web target read maintains its read audit.
create function public.preview_payroll_hourly_rate(p_org uuid,p_staff uuid,p_contract uuid,p_start date,p_end date,
  p_expected_pin text,p_candidate_rate text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  actor uuid; baseline jsonb; fresh jsonb; basis jsonb; source jsonb; parts jsonb; policy jsonb; proposed jsonb;
  close_row private.attendance_period_closes; gross0 bigint; gross1 bigint;
  a date; b date; rate0 text; seal_version bigint;
begin
  actor:=private.payroll_manager(p_org,p_staff);
  if p_contract is null or not coalesce(isfinite(p_start) and isfinite(p_end) and p_end-p_start between 1 and 31,false)
    or not coalesce(p_expected_pin~'^[a-f0-9]{64}$' and p_candidate_rate~'^[1-9][0-9]{0,8}$',false)
  then return '{"state":"held","reason":"invalid"}'::jsonb;end if;
  if p_candidate_rate::numeric>100000000 then return '{"state":"held","reason":"invalid"}'::jsonb;end if;
  baseline:=private.payroll_projection(p_org,p_staff,p_contract,p_start,p_end);
  if baseline->>'status'<>'ready' then return jsonb_build_object('state','held','reason',coalesce(baseline->>'reason','unavailable'));end if;
  if baseline->>'pin' is distinct from p_expected_pin then return '{"state":"held","reason":"stale"}'::jsonb;end if;
  source:=baseline->'snapshot';
  parts:=source->'parts'; policy:=parts->0->'policy';
  a:=(source->>'actualStart')::date;b:=(source->>'actualEnd')::date;
  -- A partial period, multiple rate segments, any external reconciliation
  -- or manually supplied calculation materials need a broader definition.
  if (a=p_start and b=p_end and jsonb_typeof(parts)='array' and jsonb_array_length(parts)=1
    and policy->>'unit'='hour' and policy->>'source'='internal'
    and baseline->'requests'='[]'::jsonb and baseline->>'external'='false'
    and source->>'inputId' is null) is not true
  then return '{"state":"held","reason":"unsupported"}'::jsonb;end if;
  rate0:=policy->>'baseYen';
  if not coalesce(rate0~'^[1-9][0-9]{0,8}(\.0+)?$',false) then return '{"state":"held","reason":"unsupported"}'::jsonb;end if;
  select * into close_row from private.attendance_period_closes s
    where (s.organization_id,s.staff_id,s.period_start,s.period_end,s.close_id)
      =(p_org,p_staff,a,b,(source->>'closeId')::uuid);
  if not found then return '{"state":"held","reason":"unsealed"}'::jsonb;end if;
  seal_version:=close_row.result_version;
  basis:=private.attendance_period_basis(p_org,p_staff,a,b);
  if (basis->>'status'='ready' and (basis->>'closeId')::uuid=close_row.close_id and basis->>'pin'=close_row.pin
    and (basis->>'resultVersion')::bigint=seal_version
    and seal_version=(source#>>'{frame,sealVersion}')::bigint) is not true
    then return '{"state":"held","reason":"attendance"}'::jsonb;end if;
  policy:=jsonb_set(policy,'{baseYen}',to_jsonb(p_candidate_rate));
  if private.payroll_valid_policy(policy) is not true then return '{"state":"held","reason":"rate"}'::jsonb;end if;
  proposed:=private.payroll_calculation(p_start,p_end,seal_version,jsonb_set(parts,'{0,policy}',policy),basis,null);
  if proposed?'reason' then return jsonb_build_object('state','held','reason',proposed->>'reason');end if;
  if proposed#>>'{detail,gross}' is null or source#>>'{detail,gross}' is null then return '{"state":"held","reason":"unavailable"}'::jsonb;end if;
  gross0:=(source#>>'{detail,gross}')::bigint;gross1:=(proposed#>>'{detail,gross}')::bigint;
  -- Recheck current target, policy and sealed facts before showing any
  -- result. A changed pin is not another hypothetical input.
  fresh:=private.payroll_projection(p_org,p_staff,p_contract,p_start,p_end);
  if fresh->>'status' is distinct from 'ready' or fresh->>'pin' is distinct from p_expected_pin
    then return '{"state":"held","reason":"stale"}'::jsonb;end if;
  if private.payroll_manager(p_org,p_staff) is distinct from actor or private.attendance_enabled(p_org) is not true then raise insufficient_privilege;end if;
  return jsonb_build_object('state','ready','pin',p_expected_pin,'currentRate',rate0,'candidateRate',p_candidate_rate,
    'currentGrossYen',gross0,'candidateGrossYen',gross1,'differenceYen',gross1-gross0);
exception when data_exception then return '{"state":"held","reason":"unsupported"}'::jsonb;
end$$;
revoke all on function public.preview_payroll_hourly_rate(uuid,uuid,uuid,date,date,text,text) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.preview_payroll_hourly_rate(uuid,uuid,uuid,date,date,text,text) to authenticated;
notify pgrst,'reload schema';
