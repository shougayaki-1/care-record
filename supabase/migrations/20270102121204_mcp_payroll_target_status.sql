-- #859: exact target/period status only. The separate Web consent and
-- identity guard are owned by the shared T0/T2 connector permission path.
-- Never call or expose a calculation or statement write RPC from OAuth.
create function public.read_mcp_payroll_target_status(p_org uuid,p_staff uuid,p_contract uuid,p_start date,p_end date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  eligible boolean;
  preview jsonb;
  prior private.attendance_v2_statements;
  candidate uuid;
  status text:='held';
  reason text;
  published boolean;
  issued boolean;
  can_publish boolean:=false;
  has_issued_history boolean:=false;
  statement_id uuid;
  response jsonb;
begin
  if p_org is null or p_staff is null or p_contract is null
    or not coalesce(isfinite(p_start) and isfinite(p_end)
      and p_start between '1000-12-01' and '9998-12-31' and p_end-p_start between 1 and 62,false)
    then raise invalid_parameter_value;end if;
  if private.mcp_payroll_status_allowed(p_org,p_staff,p_contract,p_start,p_end) is not true then
    raise insufficient_privilege;end if;

  -- Same target resolution and canonical calculation projection as
  -- public.read_payroll_target. This function does not return that projection
  -- or re-implement calculation, rounding, basis or eligibility.
  select s.settled into eligible from private.payroll_periods(p_org,p_staff,date_trunc('month',(p_end-1)::timestamp)::date) s
    where (s.contract_id,s.period_start,s.period_end)=(p_contract,p_start,p_end);
  if not found then
    reason:='stale';
  else
    if not eligible then preview:='{"status":"held","reason":"period"}'::jsonb;
    else preview:=private.payroll_projection(p_org,p_staff,p_contract,p_start,p_end);end if;
    select d.* into prior from private.attendance_v2_statements d
      join private.attendance_v2_statement_events f on f.statement_id=d.statement_id and f.stage='finalize'
      where (d.organization_id,d.contract_id,d.period_start,d.period_end)=(p_org,p_contract,p_start,p_end)
        and private.payroll_statement_staff(d)=p_staff order by d.created_at desc limit 1;
    if not eligible and prior.statement_id is not null then preview:='{"status":"held","reason":"archive"}'::jsonb;end if;
    -- Match the authorized Web history list, not only the latest version:
    -- the same exact target may have a previously issued intact statement
    -- even while its current calculation is held or pending correction.
    has_issued_history:=exists(select from private.attendance_v2_statements d
      join private.attendance_v2_statement_events f on f.statement_id=d.statement_id and f.stage='finalize'
      join private.attendance_v2_statement_events i on i.statement_id=d.statement_id and i.stage='issue'
      where (d.organization_id,d.contract_id,d.period_start,d.period_end)=(p_org,p_contract,p_start,p_end)
        and private.payroll_statement_staff(d)=p_staff and private.payroll_statement_intact(d));
    if prior.statement_id is not null and not private.payroll_statement_intact(prior) then
      reason:='history';
    elsif preview->>'status'='ready' then
      if prior.evidence_pin=preview->>'pin' then
        statement_id:=prior.statement_id;
        -- Distinguish employee release and CSV issue. Legacy release without
        -- employee publication is not a published statement.
        published:=exists(select from private.attendance_v2_statement_events r
          where r.statement_id=prior.statement_id and r.stage='release'
            and (prior.staff_id is not null or r.publication is not null));
        issued:=exists(select from private.attendance_v2_statement_events i
          where i.statement_id=prior.statement_id and i.stage='issue');
        status:=case when published then 'published' else 'finalized' end;
        -- The shared owner-only guard establishes the same payroll-manage
        -- authorization as the Web canPublish predicate. Return only a
        -- boolean, never recipient or publication-delivery details.
        can_publish:=status='finalized' and private.payroll_statement_delivery(prior) is not null;
      else
        select c.candidate_id into candidate from private.payroll_candidates c
          join private.attendance_v2_statement_events r on r.candidate_id=c.candidate_id and r.stage='review'
          where (c.organization_id,c.staff_id,c.contract_id,c.period_start,c.period_end,c.evidence_pin)
             =(p_org,p_staff,p_contract,p_start,p_end,preview->>'pin');
        status:=case when candidate is null then 'candidate' else 'reviewed' end;
      end if;
    else
      reason:=preview->>'reason';
    end if;
  end if;
  -- Finite reason vocabulary from the existing register and target.
  if reason is not null and reason not in ('paused','invalid','terms','employer','allocation','excluded','outside','partial',
    'period','transition','gap','fixed-period','future','unsealed','attendance','rules','history','archive','frequency','recipient',
    'leave','materials','precision','premium','rate','reconcile','review','rounding','stale') then reason:='unavailable';end if;
  if status='held' and reason is null then reason:='unavailable';end if;
  response:=jsonb_build_object('staff_id',p_staff,'contract_id',p_contract,'period_start',p_start,'period_end',p_end,
    'state',status,'reason',reason,'statement_id',statement_id,'csv_issued',issued,
    'can_publish',can_publish,'has_issued_history',has_issued_history);
  if private.mcp_payroll_status_allowed(p_org,p_staff,p_contract,p_start,p_end) is not true then raise insufficient_privilege;end if;
  insert into public.audit_events(organization_id,actor_id,session_id,action_type,resource_type,resource_id,outcome)
    values(p_org,auth.uid(),auth.jwt()->>'session_id','mcp.payroll.target_status.read','payroll_target',p_staff::text,'success');
  if private.mcp_payroll_status_allowed(p_org,p_staff,p_contract,p_start,p_end) is not true then raise insufficient_privilege;end if;
  return response;
end$$;
revoke all on function public.read_mcp_payroll_target_status(uuid,uuid,uuid,date,date)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_mcp_payroll_target_status(uuid,uuid,uuid,date,date) to mcp_import;
notify pgrst,'reload schema';
