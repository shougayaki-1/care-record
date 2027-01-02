-- #859 actual formal Web operation receipt. Request UUID originates in the
-- existing Web user action, not an AI claim. Only the same actor, exact
-- explicitly consented payroll target/period and requested operation.
create function public.get_mcp_payroll_operation_receipt(
  p_org uuid,p_staff uuid,p_contract uuid,p_start date,p_end date,p_operation text,p_request uuid
) returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  record_id uuid; statement_id uuid; action_stage text; response jsonb;
begin
  if p_request is null or p_operation is null
    or p_operation not in ('materials','review','finalize','release','csv_issue','csv_retrieve')
    or private.mcp_payroll_status_allowed(p_org,p_staff,p_contract,p_start,p_end) is not true
  then raise insufficient_privilege;end if;
  if p_operation='materials' then
    select i.input_id into record_id from private.payroll_period_inputs i
    join public.organization_members m on (m.id,m.organization_id,m.user_id)=(i.membership_id,i.organization_id,i.actor_id)
    where (i.organization_id,i.staff_id,i.contract_id,i.period_start,i.period_end,i.actor_id,i.request_id)
      =(p_org,p_staff,p_contract,p_start,p_end,auth.uid(),p_request);
  else
    action_stage:=case p_operation when 'csv_issue' then 'issue' when 'csv_retrieve' then 'retrieve' else p_operation end;
    if action_stage='review' then
      select e.event_id into record_id from private.attendance_v2_statement_events e
      join private.payroll_candidates c on c.candidate_id=e.candidate_id
      join public.organization_members m on (m.id,m.organization_id,m.user_id)=(e.membership_id,c.organization_id,e.actor_id)
      where (c.organization_id,c.staff_id,c.contract_id,c.period_start,c.period_end,e.actor_id,e.request_id,e.stage)
        =(p_org,p_staff,p_contract,p_start,p_end,auth.uid(),p_request,action_stage);
    else
      select e.event_id,d.statement_id into record_id,statement_id
      from private.attendance_v2_statement_events e
      join private.attendance_v2_statements d on d.statement_id=e.statement_id
      join public.organization_members m on (m.id,m.organization_id,m.user_id)=(e.membership_id,d.organization_id,e.actor_id)
      where (d.organization_id,d.contract_id,d.period_start,d.period_end,e.actor_id,e.request_id,e.stage)
        =(p_org,p_contract,p_start,p_end,auth.uid(),p_request,action_stage)
        and private.payroll_statement_staff(d)=p_staff and private.payroll_statement_intact(d)
        and (e.candidate_id is not distinct from d.candidate_id);
    end if;
  end if;
  if private.mcp_payroll_status_allowed(p_org,p_staff,p_contract,p_start,p_end) is not true then raise insufficient_privilege;end if;
  if record_id is null then return null;end if;
  response:=jsonb_build_object('state','recorded','staff_id',p_staff,'contract_id',p_contract,
    'period_start',p_start,'period_end',p_end,'request_id',p_request,'operation',p_operation,
    'record_id',record_id,'statement_id',statement_id);
  insert into public.audit_events(organization_id,actor_id,session_id,action_type,resource_type,resource_id,outcome)
    values(p_org,auth.uid(),auth.jwt()->>'session_id','mcp.payroll.receipt.read','payroll_event',record_id::text,'success');
  if private.mcp_payroll_status_allowed(p_org,p_staff,p_contract,p_start,p_end) is not true then raise insufficient_privilege;end if;
  return response;
end$$;
revoke all on function public.get_mcp_payroll_operation_receipt(uuid,uuid,uuid,date,date,text,uuid)
  from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.get_mcp_payroll_operation_receipt(uuid,uuid,uuid,date,date,text,uuid) to mcp_import;
notify pgrst,'reload schema';
