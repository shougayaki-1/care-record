-- #573. A sealed case is addressable only under BOTH purposes from 402.
-- The old all-or-denied RPC remains intact for its existing callers.
-- This private projection is a coarse filter only. A real case, cursor
-- or continuation must pass the unmodified locked context twice.
create view private.attendance_v2_payroll_candidate_queue
with (security_invoker=true) as
  select a.organization_id,a.employer_id,a.period_start,a.case_id
  from private.attendance_v2_month_close_artifacts a
  join private.attendance_v2_close_heads h on
    (h.organization_id,h.staff_id,h.close_kind,h.period_start,h.period_end_exclusive,h.active_result_version,h.head_version,h.state)=
    (a.organization_id,a.worker_id,'attendance',a.period_start,a.period_end_exclusive,a.result_version,a.head_version,'finalized')
  join private.attendance_v2_month_close_cases c on c.case_id=a.case_id
  join private.attendance_v2_privilege_bindings original on original.version=c.binding_version
  join private.attendance_v2_office_controls o on
    (o.organization_id,o.state_version,o.mode)=(a.organization_id,a.mode_version,'formal')
  where a.period_end_exclusive<=(statement_timestamp() at time zone 'Asia/Tokyo')::date
    and exists (
      select 1 from private.attendance_v2_privilege_bindings b
      join private.attendance_v2_privilege_events g on g.binding_version=b.version
      where (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.binding_kind,b.assignment_version,b.employment_version)=
        (a.organization_id,a.employer_id,a.office_id,a.worker_id,'worker',original.assignment_version,original.employment_version)
        and (g.organization_id,g.employer_id,g.holder_actor_id,g.kind,g.relation,g.mode_version)=
          (a.organization_id,a.employer_id,(select auth.uid()),'grant','other',a.mode_version)
        and ((g.operation='payroll-ordinary-candidate-read' and b.payroll_version is not null)
          or (g.operation='attendance-ordinary-calculation-read' and b.payroll_version is null))
        and b.active and b.valid_from<=a.period_start and b.valid_until>=a.period_end_exclusive
        and not exists(select 1 from private.attendance_v2_privilege_bindings n where n.replaces_version=b.version)
        and g.active and g.scope_from<=a.period_start and g.scope_until>=a.period_end_exclusive
        and (statement_timestamp() at time zone 'Asia/Tokyo')::date>=g.valid_from
        and (statement_timestamp() at time zone 'Asia/Tokyo')::date<least(g.valid_until,b.valid_until)
        and not exists(select 1 from private.attendance_v2_privilege_events n where n.replaces_version=g.version)
      having count(distinct g.operation)=2
    );
revoke all on private.attendance_v2_payroll_candidate_queue from public,anon,authenticated,service_role,mcp_import;

create function public.list_attendance_v2_ordinary_payroll_candidate_page(
  p_organization_id uuid,p_direction text default 'first',p_anchor_case_id uuid default null
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  denied constant jsonb:='{"status":"denied"}'::jsonb;
  today date:=(statement_timestamp() at time zone 'Asia/Tokyo')::date;
  backwards boolean:=p_direction='before';
  cursor_employer uuid; cursor_period date;
  candidate uuid; ctx jsonb; previous jsonb; checked jsonb:='[]'::jsonb;
  cards jsonb:='[]'::jsonb; card jsonb; examined integer:=0; more boolean:=false;
  deadline timestamptz;
begin
  if p_organization_id is null or p_direction is null or p_direction not in ('first','entry','after','before')
    or (p_direction in ('after','before'))<>(p_anchor_case_id is not null)
    or auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
    or current_setting('transaction_isolation')<>'read committed'
    or private.attendance_v2_privilege_session_at(clock_timestamp()) is distinct from true
    or not exists(select 1 from public.profiles p where p.id=auth.uid()
      and p.last_organization_id=p_organization_id and p.deleted_at is null)
  then return denied; end if;
  -- The navigation key is a card already on screen. Never accept a date,
  -- employer, offset or claim of authority supplied by the caller.
  if p_anchor_case_id is not null then
    ctx:=private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,p_anchor_case_id);
    if ctx is null or (ctx->>'periodEndExclusive')::date>today then return denied; end if;
    cursor_employer:=(ctx->>'employerId')::uuid;
    cursor_period:=(ctx->>'periodStart')::date;
    checked:=jsonb_build_array(ctx);
  end if;

  -- Match 402's employer ASC / month DESC / case ASC. Walking backwards
  -- takes the nearest preceding cards and restores their canonical order.
  -- Like 411, stop after 200 prefiltered candidates even when incorrectly
  -- provisioned grants leave no admissible case. No raw count or offset.
  for candidate in
    select q.case_id from private.attendance_v2_payroll_candidate_queue q
    where q.organization_id=p_organization_id and (p_anchor_case_id is null
      or (not backwards and (q.employer_id>cursor_employer or
        (q.employer_id=cursor_employer and (q.period_start<cursor_period
          or (q.period_start=cursor_period and q.case_id>p_anchor_case_id)))))
      or (backwards and (q.employer_id<cursor_employer or
        (q.employer_id=cursor_employer and (q.period_start>cursor_period
          or (q.period_start=cursor_period and q.case_id<p_anchor_case_id))))))
    order by case when backwards then q.employer_id end desc,
             case when backwards then q.period_start end,
             case when backwards then q.case_id end desc,
             q.employer_id,q.period_start desc,q.case_id
    limit 201
  loop
    examined:=examined+1;
    if examined>200 then return denied; end if;
    ctx:=private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,candidate);
    if ctx is null then continue; end if;
    checked:=checked||jsonb_build_array(ctx);
    if jsonb_array_length(cards)=20 then more:=true; exit; end if;
    card:=jsonb_build_array(jsonb_build_object('caseId',ctx->'caseId','workerLabel',ctx->'workerLabel',
      'periodStart',ctx->'periodStart','periodEndExclusive',ctx->'periodEndExclusive','expiresAt',ctx->'expiresAt'));
    cards:=case when backwards then card||cards else cards||card end;
    if p_direction='entry' then exit; end if;
  end loop;
  if cards='[]'::jsonb then return denied; end if;

  -- Reconcile the complete private proof, not just the five UI fields.
  -- This includes the anchor and the unreturned continuation witness.
  for previous in select v from jsonb_array_elements(checked) q(v) loop
    if private.attendance_v2_ordinary_payroll_candidate_context(p_organization_id,(previous->>'caseId')::uuid)
      is distinct from previous or previous->>'expiresAt' is null then return denied; end if;
    deadline:=least(deadline,(previous->>'expiresAt')::timestamptz);
  end loop;
  if private.attendance_v2_privilege_session_at(clock_timestamp()) is distinct from true
    or (clock_timestamp() at time zone 'Asia/Tokyo')::date<>today or deadline is null or clock_timestamp()>=deadline
  then return denied; end if;
  return jsonb_build_object('status','ready','cases',cards,
    'previousCaseId',case when p_direction='after' or (backwards and more) then cards->0->'caseId' end,
    'nextCaseId',case when backwards or more then cards->-1->'caseId' end);
exception when data_exception or no_data_found or too_many_rows or serialization_failure or deadlock_detected then return denied;
end $$;
revoke all on function public.list_attendance_v2_ordinary_payroll_candidate_page(uuid,text,uuid)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_ordinary_payroll_candidate_page(uuid,text,uuid) to authenticated;
