-- #856/#857/#858 exact receipt lookup only. Existing consent purposes and
-- canonical immutable receipt rows; no new write or external permission.
create function public.read_mcp_work_receipt(
 p_org uuid,p_staff uuid,p_request uuid,p_scope text,p_operation text,
 p_day date,p_record uuid,p_start date,p_end date
) returns jsonb language plpgsql volatile security definer set search_path='' set timezone='UTC' as $$
declare actor_staff uuid; event_row private.attendance_work_events; current_event private.attendance_work_events;
 review_row private.attendance_internal_reviews; close_row private.attendance_period_closes;
 internal_row public.internal_work_records; create_row public.internal_work_mutation_keys;
 result jsonb; history jsonb; close_state jsonb;
begin
 if p_org is null or p_staff is null or p_request is null or p_scope is null or p_scope not in ('own','admin')
   or p_operation is null or p_operation not in ('event','internal','internal_create','close')
   or (case p_operation
    when 'event' then p_day is null or not isfinite(p_day) or num_nonnulls(p_record,p_start,p_end)<>0
    when 'internal' then p_record is null or num_nonnulls(p_day,p_start,p_end)<>0
    when 'internal_create' then num_nonnulls(p_day,p_record,p_start,p_end)<>0
    when 'close' then p_scope<>'admin' or num_nonnulls(p_day,p_record)<>0
      or not coalesce(isfinite(p_start) and isfinite(p_end) and p_end-p_start between 1 and 62,false)
    else true end)
 then raise invalid_parameter_value;end if;
 if p_scope='own' then
   actor_staff:=private.mcp_personal_staff(p_org);
   if actor_staff is distinct from p_staff or private.mcp_personal_allowed(p_org,p_staff,'attendance') is not true
      then raise insufficient_privilege;end if;
 else
   if private.mcp_admin_attendance_allowed(p_org,p_staff) is not true then raise insufficient_privilege;end if;
 end if;
 if p_operation='event' then
   if p_scope='own' and private.attendance_payee(p_org,p_staff,p_day,p_day+1) is distinct from auth.uid() then raise insufficient_privilege;end if;
   select e.* into strict event_row from private.attendance_work_events e
   where (e.organization_id,e.staff_id,e.actor_id,e.request_id,e.work_date)=(p_org,p_staff,auth.uid(),p_request,p_day)
     and e.kind in ('work','break','subtract','leave') for share;
   -- The exact committed receipt and the current head are distinct. Follow
   -- only that receipt's immutable successor chain, never a staff/day list.
   with recursive chain(event_id,depth) as (
     select event_row.event_id,0
     union all select n.event_id,c.depth+1 from chain c join private.attendance_work_events n on n.prior_id=c.event_id
       where n.organization_id=p_org and n.staff_id=p_staff and n.work_date=p_day and c.depth<1000
   )
   select e.* into strict current_event from chain c join private.attendance_work_events e using(event_id)
     where not exists(select from private.attendance_work_events n where n.prior_id=e.event_id);
   result:=jsonb_build_object('resource_id',event_row.event_id,'day',p_day,'event_kind',event_row.kind,
     'receipt_state',event_row.state,'current_state',current_event.state,'current_resource_id',current_event.event_id,
     'current',current_event.event_id=event_row.event_id);
 elsif p_operation='internal_create' then
   select k.* into strict create_row from public.internal_work_mutation_keys k
    where (k.organization_id,k.actor_id,k.idempotency_key)=(p_org,auth.uid(),p_request) for share;
   select i.* into strict internal_row from public.internal_work_records i
    where (i.organization_id,i.staff_id,i.id,i.recorded_by)=(p_org,p_staff,create_row.record_id,auth.uid())
     and i.deleted_at is null for share;
   if private.attendance_internal_author(p_org,p_staff,auth.uid()) is not true or
     private.get_member_internal_work_scope(p_org,auth.uid(),'view')='none'
     or (p_scope='own' and private.attendance_payee(p_org,p_staff,(internal_row.start_at at time zone 'Asia/Tokyo')::date,
           (internal_row.start_at at time zone 'Asia/Tokyo')::date+1) is distinct from auth.uid())
     then raise insufficient_privilege;end if;
   result:=jsonb_build_object('resource_id',internal_row.id,'receipt_state','created','current_state',internal_row.status,'current',true);
 elsif p_operation='internal' then
   select h.* into strict review_row from private.attendance_internal_reviews h
    where (h.organization_id,h.staff_id,h.actor_id,h.request_id,h.record_id)=(p_org,p_staff,auth.uid(),p_request,p_record) for share;
   select i.* into strict internal_row from public.internal_work_records i
    where (i.organization_id,i.staff_id,i.id)=(p_org,p_staff,p_record) and i.deleted_at is null for share;
   -- Personal receipt lookup is limited to the actual record author's
   -- existing resubmission route. Approval receipts need the admin gate.
   if p_scope='own' and (review_row.verb<>'resubmit'
      or private.attendance_internal_author(p_org,p_staff,internal_row.recorded_by) is not true
      or private.get_member_internal_work_scope(p_org,auth.uid(),'view')='none'
      or private.attendance_payee(p_org,p_staff,(internal_row.start_at at time zone 'Asia/Tokyo')::date,
          (internal_row.start_at at time zone 'Asia/Tokyo')::date+1) is distinct from auth.uid())
     then raise insufficient_privilege;end if;
   result:=jsonb_build_object('resource_id',review_row.review_id,'record_id',p_record,
     'receipt_state',case review_row.verb when 'approve' then 'approved' when 'remand' then 'remanded' else 'pending' end,
     'current_state',internal_row.status,'current',not exists(select from private.attendance_internal_reviews h
       where (h.organization_id,h.staff_id,h.record_id)=(p_org,p_staff,p_record)
         and h.review_id<>review_row.review_id and h.recorded_at>=review_row.recorded_at));
 else
   select c.* into strict close_row from private.attendance_period_closes c
     where (c.organization_id,c.staff_id,c.actor_id,c.request_id,c.period_start,c.period_end)
       =(p_org,p_staff,auth.uid(),p_request,p_start,p_end) for share;
   close_state:=private.attendance_close_view(p_org,p_staff,p_start,p_end);
   select h into strict history from jsonb_array_elements(close_state->'history') h where h->>'id'=close_row.close_id::text;
   result:=jsonb_build_object('resource_id',close_row.close_id,'start',p_start,'end',p_end,
     'receipt_state','sealed','current_state',case when history->>'current'='true' then 'sealed' else 'stale' end,
     'current',history->'current');
 end if;
 -- No raw reason, narrative, time intervals, worker names or money. Check
 -- exact live consent again after audit serialization before answering.
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome,details)
  values(p_org,auth.uid(),'mcp.work_receipt.read','mcp_personal_overview',null,'success',jsonb_build_object('operation',p_operation,'scope',p_scope));
 if p_scope='own' then
   if private.mcp_personal_staff(p_org) is distinct from p_staff or private.mcp_personal_allowed(p_org,p_staff,'attendance') is not true then raise insufficient_privilege;end if;
 elsif private.mcp_admin_attendance_allowed(p_org,p_staff) is not true then raise insufficient_privilege;end if;
 return result||jsonb_build_object('request_id',p_request,'staff_id',p_staff,'operation',p_operation,'scope',p_scope);
exception when no_data_found or too_many_rows then raise insufficient_privilege;
end$$;
revoke all on function public.read_mcp_work_receipt(uuid,uuid,uuid,text,text,date,uuid,date,date) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_mcp_work_receipt(uuid,uuid,uuid,text,text,date,uuid,date,date) to mcp_import;
