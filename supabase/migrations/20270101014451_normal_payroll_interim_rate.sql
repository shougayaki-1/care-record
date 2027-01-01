-- #281. Permit an explicit change between two saved payroll rates.
-- Preserve the RPC signature, grants, authenticated audit and immutable
-- statement history. The request fingerprint also binds the successor ID.
create or replace function public.save_payroll_terms(
  p_org uuid,p_staff uuid,p_contract uuid,p_previous uuid,p_from date,p_until date,
  p_policy jsonb,p_reason text,p_request uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  member_id uuid;
  scope jsonb;
  current_term private.attendance_v2_statement_terms;
  next_term uuid;
  next_start date;
  policy_input jsonb:=p_policy;
  proposed uuid;
  term_id uuid;
  employer uuid;
  worker uuid;
  pin text;
  reason text:=nullif(btrim(p_reason),'');
begin
  member_id:=private.payroll_manager(p_org,p_staff);
  if private.attendance_enabled(p_org) is not true then return '{"status":"held","reason":"paused"}'::jsonb;end if;
  -- A middle insertion carries the observed successor separately from
  -- the pay policy. Only the policy is stored or used for calculation.
  if jsonb_typeof(p_policy)='object' and p_policy ? 'nextTerm' then
    if (p_policy-array['nextTerm','policy']='{}'::jsonb
      and jsonb_typeof(p_policy->'policy')='object'
      and p_policy->>'nextTerm'~'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and p_previous is not null and p_contract is not null and p_until is not null) is not true
    then return '{"status":"held","reason":"invalid"}'::jsonb;end if;
    next_term:=(p_policy->>'nextTerm')::uuid;
    p_policy:=p_policy->'policy';
  end if;
  if p_request is null or p_from is null or p_from not between '1001-01-01' and '9998-12-31'
    or (p_until is not null and (p_until<=p_from or p_until>'9999-01-01'))
    or private.payroll_valid_policy(p_policy) is not true or length(reason)>300
    or (p_previous is not null and reason is null)
  then return '{"status":"held","reason":"invalid"}'::jsonb;end if;
  perform private.attendance_lock_period(p_org,p_staff);
  select * into current_term from private.attendance_v2_statement_terms
    where (actor_id,request_id)=(auth.uid(),p_request);
  if found then
    if (current_term.organization_id,current_term.staff_id,current_term.prior_policy,current_term.effective_from,
        current_term.effective_until,current_term.policy,current_term.change_reason)
      is distinct from (p_org,p_staff,p_previous,p_from,p_until,p_policy,reason)
      or (p_contract is not null and current_term.contract_id<>p_contract)
      or current_term.fingerprint is distinct from private.attendance_v2_month_close_hash(jsonb_build_array(
        p_org,p_staff,current_term.employer_id,current_term.worker_id,current_term.contract_id,
        p_previous,p_from,p_until,policy_input))
    then return '{"status":"held","reason":"stale"}'::jsonb;end if;
    return jsonb_build_object('status','unchanged','id',current_term.mandate_id);
  end if;
  scope:=private.attendance_staff_scope(p_org,p_staff,p_from);
  employer:=(scope->>'employerId')::uuid;
  worker:=(scope->>'workerId')::uuid;
  if employer is null or worker is null then return '{"status":"held","reason":"employer"}'::jsonb;end if;
  perform pg_advisory_xact_lock(hashtextextended('payroll:'||employer::text||':'||worker::text,0));
  if p_contract is not null then
    select * into current_term from private.attendance_v2_statement_terms x
    where (x.organization_id,x.staff_id,x.employer_id,x.worker_id,x.contract_id)=(p_org,p_staff,employer,worker,p_contract)
      and not exists(select from private.attendance_v2_statement_terms z where z.supersedes=x.mandate_id)
      and (next_term is null or x.mandate_id=p_previous)
    -- Legacy callers may only correct a start, prepend the first interval
    -- or append after the last. A split must identify both adjacent versions.
    order by (x.effective_from=p_from) desc,
      case when p_from<min(x.effective_from) over () then x.effective_from end,
      x.effective_from desc limit 1;
    if not found or p_previous is distinct from current_term.mandate_id then return '{"status":"held","reason":"stale"}'::jsonb;end if;
    if next_term is not null then
      -- A newly inserted intervening rate is also a conflicting change,
      -- even if the two originally selected terms are both still active.
      select s.starts into next_start from (
        select t.starts,t.mandate_id,t.employer_id,t.worker_id from private.payroll_schedule(p_org,p_staff) t
        where t.contract_id=p_contract and t.starts>current_term.effective_from
        order by t.starts limit 1
      ) s where (s.mandate_id,s.employer_id,s.worker_id)=(next_term,employer,worker);
      if not found then return '{"status":"held","reason":"stale"}'::jsonb;end if;
      -- A split replaces precisely the tail of an existing rate. If the
      -- previous rate already expired, an explicitly entered interval may
      -- cover all or part of a gap. Never infer a rate across the gap.
      if p_from<=current_term.effective_from or p_until>next_start or
        (p_from<coalesce(current_term.effective_until,'infinity')
          and p_until<>least(current_term.effective_until,next_start))
      then return '{"status":"held","reason":"gap"}'::jsonb;end if;
    end if;
    if (p_from,p_until,p_policy) is not distinct from (current_term.effective_from,current_term.effective_until,current_term.policy)
    then return jsonb_build_object('status','unchanged','id',current_term.mandate_id);end if;
    if p_from<current_term.effective_from and (
      p_until is distinct from current_term.effective_from or exists(
        select from private.payroll_schedule(p_org,p_staff) s
        where s.contract_id=p_contract and s.starts<current_term.effective_from))
    then return '{"status":"held","reason":"gap"}'::jsonb;end if;
    if (p_policy->'closingDay',p_policy->'shortMonth',p_policy->'source')
        is distinct from (current_term.policy->'closingDay',current_term.policy->'shortMonth',current_term.policy->'source')
      and exists(select from private.attendance_v2_statements d where d.contract_id=p_contract
        and d.period_end>p_from and d.period_start<coalesce(p_until,'infinity'))
    then return '{"status":"held","reason":"fixed-period"}'::jsonb;end if;
  elsif p_previous is not null then return '{"status":"held","reason":"stale"}'::jsonb;
  end if;
  proposed:=coalesce(p_contract,gen_random_uuid());
  -- Do not assign another office's contract, or implicitly allocate the
  -- same employment to two payroll sources. Do not reveal the other office.
  if exists(select from private.attendance_v2_statement_terms x
    where (x.employer_id,x.worker_id)=(employer,worker)
      and x.contract_id<>proposed and x.effective_from<coalesce(p_until,'infinity')
      and coalesce(x.effective_until,'infinity')>p_from
      and not exists(select from private.attendance_v2_statement_terms z where z.supersedes=x.mandate_id)
      and not exists(select from private.attendance_v2_statement_terms z where z.contract_id=x.contract_id
        and z.effective_from>x.effective_from and z.effective_from<=p_from))
    or exists(select from private.attendance_v2_statements d where (d.employer_id,d.worker_id)=(employer,worker)
      and d.contract_id<>proposed and d.period_end>p_from and d.period_start<coalesce(p_until,'infinity')
      and coalesce((d.snapshot->>'actualEnd')::date,d.period_end)>p_from
      and coalesce((d.snapshot->>'actualStart')::date,d.period_start)<coalesce(p_until,'infinity'))
  then return '{"status":"held","reason":"allocation"}'::jsonb;end if;
  pin:=private.attendance_v2_month_close_hash(jsonb_build_array(p_org,p_staff,employer,worker,proposed,
    p_previous,p_from,p_until,policy_input));
  insert into private.attendance_v2_statement_terms (
    organization_id,staff_id,employer_id,worker_id,contract_id,effective_from,effective_until,
    policy,change_reason,actor_id,membership_id,request_id,prior_policy,supersedes,fingerprint)
  values(p_org,p_staff,employer,worker,proposed,p_from,p_until,p_policy,reason,auth.uid(),member_id,p_request,p_previous,
    case when p_from=current_term.effective_from then p_previous end,pin)
  returning mandate_id into term_id;
  perform private.payroll_audit(p_org,'terms',term_id,p_request);
  if private.payroll_manager(p_org,p_staff)<>member_id or private.attendance_enabled(p_org) is not true
  then raise insufficient_privilege;end if;
  return jsonb_build_object('status','recorded','id',term_id);
exception when unique_violation then return '{"status":"held","reason":"stale"}'::jsonb;
end $$;
