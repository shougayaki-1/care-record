-- #281 / #301 / #455. Changing a future contractual end must not
-- invalidate an unrelated period or force re-approval of an existing issue.
-- No existing terms, inputs, publications, versions or receipts are edited.
create or replace function private.payroll_plan(p_org uuid,p_staff uuid,p_contract uuid,p_start date,p_end date)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare
  d date;
  m date;
  row_policy record;
  evidence private.attendance_v2_statement_terms;
  predecessor private.attendance_v2_statement_terms;
  scope jsonb;
  day_key text;
  retired boolean:=false;
  versions text[]:='{}'::text[];
  employer uuid;
  worker uuid;
  parts jsonb:='[]'::jsonb;
  starts date;
  ends date;
  clip_start date;
  clip_end date;
  first_id uuid;
  prev_end date;
  a date;
  b date;
begin
  if (isfinite(p_start) and isfinite(p_end) and p_end-p_start between 1 and 31) is not true
  then return '{"reason":"period"}'::jsonb;end if;
  m:=date_trunc('month',(p_end-1)::timestamp)::date;
  if not exists(select from private.payroll_month(p_org,p_staff,m) s
    where s.settled and (s.contract_id,s.period_start,s.period_end)=(p_contract,p_start,p_end))
  then return '{"reason":"period"}'::jsonb;end if;
  select s.period_end into prev_end from private.payroll_month(p_org,p_staff,m-1) s where s.contract_id=p_contract;
  if prev_end is not null and prev_end<>p_start then return '{"reason":"transition"}'::jsonb;end if;
  for row_policy in
    select s.*,lead(s.starts) over(order by s.starts) next_start
    from private.payroll_schedule(p_org,p_staff) s
    where s.contract_id=p_contract and s.starts<p_end and coalesce(s.ends,'infinity')>p_start order by s.starts
  loop
    if worker is null then
      employer:=row_policy.employer_id;
      worker:=row_policy.worker_id;
    end if;
    if (employer,worker)<>(row_policy.employer_id,row_policy.worker_id) then return '{"reason":"employer"}'::jsonb;end if;
    a:=greatest(p_start,row_policy.starts);
    b:=least(p_end,row_policy.ends);
    clip_start:=null;
    clip_end:=null;
    d:=a;
    while d<b loop
      scope:=private.attendance_staff_scope(p_org,p_staff,d);
      if (scope->>'payrollEligible')::boolean is true then
        if (employer,worker) is distinct from ((scope->>'employerId')::uuid,(scope->>'workerId')::uuid)
        then return '{"reason":"employer"}'::jsonb;end if;
        if ends is not null and ends<>d then return '{"reason":"gap"}'::jsonb;end if;
        starts:=coalesce(starts,d);
        ends:=d+1;
        clip_start:=coalesce(clip_start,d);
        clip_end:=ends;
        -- Eligibility is checked for this exact day above. A group edit,
        -- including a first local roster setting, is an authorization change,
        -- not a correction of every historical wage. A verified assignment
        -- revision still belongs to the evidence for its effective days.
        day_key:=coalesce(scope->>'assignmentVersion','local');
        versions:=array_append(versions,day_key);
      elsif scope->>'employerId' is null then
        -- An empty day alone proves nothing. Only the last assigned day's
        -- approved employment can establish a terminal boundary. Rehires,
        -- incidents, a revoked link or an earlier assignment gap stay held.
        if not retired then
          if ends is distinct from d or day_key is null or day_key='local'
          then return '{"reason":"employer"}'::jsonb;end if;
          with live as materialized (
            select * from private.attendance_v2_identity_live_revisions(employer,worker,statement_timestamp())
          )
          select exists(select from live a1 join live e1 on e1.entity_id=a1.employment_contract_id
            where a1.kind='assignment' and a1.version=day_key::bigint
              and (a1.organization_id,a1.legacy_staff_id)=(p_org,p_staff)
              and e1.kind='employment' and e1.effective_until=d)
            and not exists(select from live e2 where e2.kind='employment' and e2.effective_from<p_end
              and coalesce(e2.effective_until,'infinity')>d)
            and not exists(select from private.attendance_v2_identity_revisions r
              where (r.kind,r.organization_id,r.legacy_staff_id)=('assignment',p_org,p_staff)
                and r.version<>day_key::bigint and r.effective_from<p_end and coalesce(r.effective_until,'infinity')>d
                and r.approved_at<=statement_timestamp() and not exists(select from private.attendance_v2_identity_revisions n
                  where n.replaces_version=r.version and n.approved_at<=statement_timestamp()))
            and not (select blocked from private.attendance_v2_identity_incident_state(employer,worker,d,p_end,statement_timestamp()))
          into retired;
          if retired is not true then return '{"reason":"employer"}'::jsonb;end if;
        end if;
      elsif (scope->>'from' is null or (scope->>'from')::date<=d)
        and (scope->>'until' is null or (scope->>'until')::date>d)
      then return '{"reason":"excluded"}'::jsonb;
      end if;
      d:=d+1;
    end loop;
    if clip_start is not null then
      -- Eligibility, clipping, source and values come from the live schedule.
      -- Keep the original evidence only along consecutive end-date edits
      -- that are identical over this period. Never skip an intervening rate
      -- or a gap, even if a later change restores the same amount.
      select * into strict evidence from private.attendance_v2_statement_terms t
        where t.mandate_id=row_policy.mandate_id;
      while evidence.supersedes is not null loop
        select * into strict predecessor from private.attendance_v2_statement_terms t
          where t.mandate_id=evidence.supersedes;
        exit when (predecessor.organization_id,predecessor.staff_id,predecessor.employer_id,
                   predecessor.worker_id,predecessor.contract_id,predecessor.effective_from,predecessor.policy)
             is distinct from (p_org,p_staff,employer,worker,p_contract,row_policy.starts,row_policy.policy)
          or least(predecessor.effective_until,p_end,row_policy.next_start)<>b;
        evidence:=predecessor;
      end loop;
      first_id:=coalesce(first_id,evidence.mandate_id);
      parts:=parts||jsonb_build_object('id',evidence.mandate_id,'policy',row_policy.policy,
        'fingerprint',evidence.fingerprint,'from',clip_start,'until',clip_end);
    end if;
  end loop;
  if first_id is null then return '{"reason":"outside"}'::jsonb;end if;
  -- A missing rate at either edge is not a hiring or termination event.
  -- A different, adjacent contract can legitimately cover those days.
  if (starts>p_start or ends<p_end) and exists (
    select from generate_series(0,p_end-p_start-1) x(i)
    where (p_start+i<starts or p_start+i>=ends)
      and (private.attendance_staff_scope(p_org,p_staff,p_start+i)->>'payrollEligible')::boolean
      and not exists(select from private.payroll_schedule(p_org,p_staff) t
        where t.contract_id<>p_contract and (t.employer_id,t.worker_id)=(employer,worker)
          and t.starts<=p_start+i and coalesce(t.ends,'infinity')>p_start+i))
  then return '{"reason":"gap"}'::jsonb;end if;
  if exists(select from private.attendance_v2_statements s where (s.employer_id,s.worker_id)=(employer,worker)
    and s.period_end>starts and s.period_start<ends
    and ((s.contract_id,s.period_start,s.period_end)<>(p_contract,p_start,p_end))
    and coalesce((s.snapshot->>'actualStart')::date,s.period_start)<ends
    and coalesce((s.snapshot->>'actualEnd')::date,s.period_end)>starts)
    or exists(select from private.attendance_v2_external_payroll_results r
      join private.attendance_v2_external_payroll_events e using(result_id)
      where (r.employer_id,r.staff_id,e.stage)=(employer,worker,'finalize')
        and r.period_start<ends and r.period_end>starts)
    or exists(select from private.attendance_v2_payroll_verifications r
      join private.attendance_v2_payroll_verification_events e using(verification_id)
      where (r.employer_id,r.staff_id,e.stage)=(employer,worker,'finalize')
        and r.period_start<ends and r.period_end>starts)
    or exists(select from private.attendance_v2_ordinary_payroll_cases r
      join private.attendance_v2_ordinary_payroll_results e using(case_id)
      where (r.employer_id,r.staff_id)=(employer,worker) and r.period_start<ends and r.period_end>starts)
  then return '{"reason":"allocation"}'::jsonb;end if;
  return jsonb_build_object('actualStart',starts,'actualEnd',ends,'employerId',employer,'workerId',worker,
    'mandateId',first_id,'parts',parts,'scopePin',private.attendance_v2_month_close_hash(to_jsonb(versions)));
end $$;

-- Limit invalidation to the symmetric difference of old and new coverage
-- when only the exclusive end of a term changed. The next version limits
-- both sides. Changes of rate or identity still require full comparison.
create or replace function private.recalc_terms_change()
returns trigger language plpgsql volatile security definer set search_path='' as $$
declare
  prior private.attendance_v2_statement_terms;
  hi date;
  old_end date;
  new_end date;
begin
  select min(starts) into hi from private.payroll_schedule(new.organization_id,new.staff_id)
    where contract_id=new.contract_id and starts>new.effective_from;
  new_end:=least(hi,new.effective_until,'infinity'::date);
  if new.supersedes is not null then
    select * into strict prior from private.attendance_v2_statement_terms where mandate_id=new.supersedes;
    old_end:=least(hi,prior.effective_until,'infinity'::date);
    if (prior.organization_id,prior.staff_id,prior.employer_id,prior.worker_id,prior.contract_id,
        prior.effective_from,prior.policy)
      is not distinct from (new.organization_id,new.staff_id,new.employer_id,new.worker_id,new.contract_id,
        new.effective_from,new.policy) then
      perform private.recalc_capture('payroll-rate',new.organization_id,new.staff_id,
        least(old_end,new_end),greatest(old_end,new_end));
      return null;
    end if;
    perform private.recalc_capture('payroll-rate',prior.organization_id,prior.staff_id,prior.effective_from,old_end);
  end if;
  perform private.recalc_capture('payroll-rate',new.organization_id,new.staff_id,new.effective_from,new_end);
  return null;
end $$;

revoke all on function private.payroll_plan(uuid,uuid,uuid,date,date),private.recalc_terms_change()
  from public,anon,authenticated,service_role,mcp_import;
