-- #281 stage 2: page an assigned queue instead of discarding everything after its first slice.
-- The only continuation key exposed is an ID already disclosed by the existing case reader.
-- Re-read the anchor inside the current session/scope; never accept an employer, actor,
-- date from another assignment, raw scan offset, or hidden candidate ID as the authority.
-- Keep the operational ceiling of the established #510 inbox: at most 120 candidate
-- readers per call. The 121st slot is a sentinel, not permission to disclose a row.
-- Fail closed if a full scan cannot establish completeness; never call it an empty queue.

create function public.list_attendance_v2_duty_orders_page(p_org uuid,p_day date,p_after uuid default null,p_reverse boolean default false)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare r record;item jsonb;cards jsonb:='[]'::jsonb;first_id uuid;last_id uuid;back_id uuid;next_id uuid;seen int:=0;
  deadline timestamptz:='infinity'::timestamptz;anchor_employer uuid;
begin
  if p_day is null or private.is_session_active() is not true or p_org is null or p_reverse is null or (p_reverse and p_after is null) or auth.uid() is null or auth.role() is distinct from 'authenticated'
    or auth.jwt()->>'client_id' is not null or current_setting('transaction_isolation')<>'read committed'
    or not exists(select from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null)
    or private.attendance_v2_manual_initial_session_at(clock_timestamp()) is not true then return null;end if;
  if p_after is not null then
    select o.employer_id,o.expires_at into anchor_employer,deadline
      from private.attendance_v2_duty_orders o
    join private.attendance_v2_privilege_events e on e.version=o.approve_pin and e.holder_actor_id=auth.uid()
    where o.organization_id=p_org and o.work_date=p_day and o.expires_at>clock_timestamp() and o.order_id=p_after;
    if not found or (public.review_attendance_v2_duty_order(p_org,p_after,'open',null,null)->>'status') is distinct from 'ready' then return null;end if;
  end if;
  for r in select o.order_id id,o.expires_at
    from private.attendance_v2_duty_orders o
    join private.attendance_v2_privilege_events e on e.version=o.approve_pin and e.holder_actor_id=auth.uid()
    where o.organization_id=p_org and o.work_date=p_day and o.expires_at>clock_timestamp()
    and (p_after is null or (not p_reverse and (o.employer_id,o.order_id)>(anchor_employer,p_after))
      or (p_reverse and (o.employer_id,o.order_id)<(anchor_employer,p_after)))
    order by case when p_reverse then o.employer_id end desc, case when p_reverse then o.order_id end desc,
      o.employer_id,o.order_id limit 121
  loop
    seen:=seen+1;
    if seen>120 then return null;end if;
    item:=public.review_attendance_v2_duty_order(p_org,r.id,'open',null,null);
    if item->>'status' is distinct from 'ready' then continue;end if;
    deadline:=least(deadline,r.expires_at);
    item:=jsonb_build_object('orderId',r.id,'card',item);
    if p_reverse then cards:=jsonb_build_array(item)||cards;else cards:=cards||jsonb_build_array(item);end if;
    first_id:=coalesce(first_id,r.id);last_id:=r.id;
    exit when jsonb_array_length(cards)=20;
  end loop;
  if deadline<=clock_timestamp() or not exists(select from public.profiles p
    where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null)
    or private.attendance_v2_manual_initial_session_at(clock_timestamp()) is not true then return null;end if;
  -- Do not probe the next unshown case: some readers refresh the candidate and audit access.
  -- A full page may therefore lead to an empty last page. Both directions use admitted IDs.
  if p_reverse then
    next_id:=first_id;
    if jsonb_array_length(cards)=20 then back_id:=last_id;end if;
  else
    if p_after is not null then back_id:=first_id;end if;
    if jsonb_array_length(cards)=20 then next_id:=last_id;end if;
  end if;
  return jsonb_build_object('rows',cards,'next',next_id,'previous',back_id);
exception when serialization_failure or deadlock_detected then return null;
end$$;
revoke all on function public.list_attendance_v2_duty_orders_page(uuid,date,uuid,boolean) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_duty_orders_page(uuid,date,uuid,boolean) to authenticated;

create function public.list_attendance_v2_multi_office_tasks_page(p_org uuid,p_after uuid default null,p_reverse boolean default false)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare r record;item jsonb;cards jsonb:='[]'::jsonb;first_id uuid;last_id uuid;back_id uuid;next_id uuid;seen int:=0;
  deadline timestamptz:='infinity'::timestamptz;anchor_employer uuid;anchor_day date;
begin
  if p_org is null or p_reverse is null or (p_reverse and p_after is null) or auth.uid() is null or auth.role() is distinct from 'authenticated'
    or auth.jwt()->>'client_id' is not null or current_setting('transaction_isolation')<>'read committed'
    or not exists(select from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null)
    or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
  if p_after is not null then
    select c.employer_id,t.work_date,c.expires_at into anchor_employer,anchor_day,deadline
      from private.attendance_v2_multi_office_tasks t
    join private.attendance_v2_month_close_cases c using(case_id)
    where t.reviewer=auth.uid() and c.organization_id=p_org and c.expires_at>clock_timestamp() and t.task_id=p_after;
    if not found or public.review_attendance_v2_multi_office(p_org,p_after,'read','') is null then return null;end if;
  end if;
  for r in select t.task_id id,c.expires_at
    from private.attendance_v2_multi_office_tasks t
    join private.attendance_v2_month_close_cases c using(case_id)
    where t.reviewer=auth.uid() and c.organization_id=p_org and c.expires_at>clock_timestamp()
    and (p_after is null or (not p_reverse and (c.employer_id>anchor_employer or
      (c.employer_id=anchor_employer and (t.work_date<anchor_day or (t.work_date=anchor_day and t.task_id>p_after)))))
      or (p_reverse and (c.employer_id<anchor_employer or
      (c.employer_id=anchor_employer and (t.work_date>anchor_day or (t.work_date=anchor_day and t.task_id<p_after))))))
    order by case when p_reverse then c.employer_id end desc,case when p_reverse then t.work_date end asc,
      case when p_reverse then t.task_id end desc,c.employer_id,t.work_date desc,t.task_id limit 121
  loop
    seen:=seen+1;
    if seen>120 then return null;end if;
    item:=public.review_attendance_v2_multi_office(p_org,r.id,'read','');
    if item is null then continue;end if;
    deadline:=least(deadline,r.expires_at);
    item:=jsonb_build_object('task',r.id,'day',item->'day','state',item->'state');
    if p_reverse then cards:=jsonb_build_array(item)||cards;else cards:=cards||jsonb_build_array(item);end if;
    first_id:=coalesce(first_id,r.id);last_id:=r.id;
    exit when jsonb_array_length(cards)=10;
  end loop;
  if deadline<=clock_timestamp() or not exists(select from public.profiles p
    where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null)
    or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
  -- Do not probe the next unshown case: some readers refresh the candidate and audit access.
  -- A full page may therefore lead to an empty last page. Both directions use admitted IDs.
  if p_reverse then
    next_id:=first_id;
    if jsonb_array_length(cards)=10 then back_id:=last_id;end if;
  else
    if p_after is not null then back_id:=first_id;end if;
    if jsonb_array_length(cards)=10 then next_id:=last_id;end if;
  end if;
  return jsonb_build_object('rows',cards,'next',next_id,'previous',back_id);
exception when serialization_failure or deadlock_detected then return null;
end$$;
revoke all on function public.list_attendance_v2_multi_office_tasks_page(uuid,uuid,boolean) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_multi_office_tasks_page(uuid,uuid,boolean) to authenticated;

create function public.list_attendance_v2_workflow_page(p_org uuid,p_after uuid default null,p_reverse boolean default false)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare r record;item jsonb;cards jsonb:='[]'::jsonb;first_id uuid;last_id uuid;back_id uuid;next_id uuid;seen int:=0;
  deadline timestamptz:='infinity'::timestamptz;
begin
  if p_org is null or p_reverse is null or (p_reverse and p_after is null) or auth.uid() is null or auth.role() is distinct from 'authenticated'
    or auth.jwt()->>'client_id' is not null or current_setting('transaction_isolation')<>'read committed'
    or not exists(select from public.profiles p where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null)
    or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
  if p_after is not null then
    select c.expires_at into deadline from private.attendance_v2_workflow_cases c
    where c.organization_id=p_org and auth.uid() in (c.actor_id,c.reviewer)
    and c.expires_at>clock_timestamp()
    and not exists(select from private.attendance_v2_workflow_events e where e.ticket=c.ticket and e.action in ('reject','cancel'))
    and not exists(select from private.attendance_v2_workflow_revocations v where v.ticket=c.ticket)
    and not (c.actor_id=auth.uid() and c.purpose='gross_lines')
    and (c.actor_id=auth.uid() or c.purpose='gross_lines' or exists
      (select from private.attendance_v2_workflow_events e where e.ticket=c.ticket and e.action='submit')) and c.ticket=p_after;
    if not found or public.attendance_v2_workflow(p_org,p_after,'read') is null then return null;end if;
  end if;
  for r in select c.ticket id,c.expires_at from private.attendance_v2_workflow_cases c
    where c.organization_id=p_org and auth.uid() in (c.actor_id,c.reviewer)
    and c.expires_at>clock_timestamp()
    and not exists(select from private.attendance_v2_workflow_events e where e.ticket=c.ticket and e.action in ('reject','cancel'))
    and not exists(select from private.attendance_v2_workflow_revocations v where v.ticket=c.ticket)
    and not (c.actor_id=auth.uid() and c.purpose='gross_lines')
    and (c.actor_id=auth.uid() or c.purpose='gross_lines' or exists
      (select from private.attendance_v2_workflow_events e where e.ticket=c.ticket and e.action='submit'))
    and (p_after is null or (not p_reverse and c.ticket>p_after) or (p_reverse and c.ticket<p_after))
    order by case when p_reverse then c.ticket end desc,c.ticket limit 121
  loop
    seen:=seen+1;
    if seen>120 then return null;end if;
    item:=public.attendance_v2_workflow(p_org,r.id,'read');
    if item is null then continue;end if;
    deadline:=least(deadline,r.expires_at);
    item:=(item-'figures')||jsonb_build_object('ticket',r.id);
    if p_reverse then cards:=jsonb_build_array(item)||cards;else cards:=cards||jsonb_build_array(item);end if;
    first_id:=coalesce(first_id,r.id);last_id:=r.id;
    exit when jsonb_array_length(cards)=20;
  end loop;
  if deadline<=clock_timestamp() or not exists(select from public.profiles p
    where p.id=auth.uid() and p.last_organization_id=p_org and p.deleted_at is null)
    or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
  -- Do not probe the next unshown case: some readers refresh the candidate and audit access.
  -- A full page may therefore lead to an empty last page. Both directions use admitted IDs.
  if p_reverse then
    next_id:=first_id;
    if jsonb_array_length(cards)=20 then back_id:=last_id;end if;
  else
    if p_after is not null then back_id:=first_id;end if;
    if jsonb_array_length(cards)=20 then next_id:=last_id;end if;
  end if;
  return jsonb_build_object('rows',cards,'next',next_id,'previous',back_id);
exception when serialization_failure or deadlock_detected then return null;
end$$;
revoke all on function public.list_attendance_v2_workflow_page(uuid,uuid,boolean) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_workflow_page(uuid,uuid,boolean) to authenticated;

-- The personal summary promises the latest ten *visible* notices.
create or replace function public.list_attendance_v2_own_comparisons(p_org uuid,p_mode bigint,p_grant bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare r record; item jsonb; items jsonb:='[]'::jsonb; checked int:=0; deadline timestamptz:='infinity'::timestamptz;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
   or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 for r in select p.decision_id,p.expires_at from private.attendance_v2_published_comparisons p
   where (p.organization_id,p.actor_id,p.mode_version,p.grant_version)=(p_org,auth.uid(),p_mode,p_grant)
   and p.recorded_at<=clock_timestamp() and p.expires_at>clock_timestamp()
   and not exists(select from private.attendance_v2_comparison_withdrawals w where w.decision_id=p.decision_id)
   and (p.purpose<>'gross_lines' or not exists (
     select from (select enabled,recorded_at from private.attendance_v2_own_payroll_visibility
       where organization_id=p_org order by version desc limit 1) policy
     where not policy.enabled or p.recorded_at<=policy.recorded_at))
   order by p.recorded_at desc,p.decision_id limit 121
 loop
  checked:=checked+1;
  if checked>120 then return null;end if;
  item:=public.read_attendance_v2_published_comparison(p_org,p_mode,p_grant,r.decision_id);
  if item is not null then
   deadline:=least(deadline,r.expires_at);
   items:=items||jsonb_build_array(jsonb_build_object('decision',r.decision_id,'day',item->'day','purpose',item->'purpose'));
   exit when jsonb_array_length(items)=10;
  end if;
 end loop;
 if deadline<=clock_timestamp() or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 return items;
end$$;
revoke all on function public.list_attendance_v2_own_comparisons(uuid,bigint,bigint)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_own_comparisons(uuid,bigint,bigint) to authenticated;
