create or replace function public.attendance_v2_workflow(p_org uuid,p_ticket uuid,p_action text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_workflow_cases%rowtype; phase text; own boolean; event uuid;
begin
 if p_action is null or p_action not in ('read','submit','approve','reject','cancel')
   or current_setting('transaction_isolation')<>'read committed'
   or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 select * into c from private.attendance_v2_workflow_cases where ticket=p_ticket and organization_id=p_org
  and auth.uid() in (actor_id,reviewer);
 if not found then return null;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=c.employer_id for share;
 if not found then return null;end if;
 -- Same employer -> case ordering as changes from a native approval.
 -- Assignments are immutable. Re-check any withdrawals after acquiring the lock.
 perform 1 from private.attendance_v2_workflow_cases where ticket=c.ticket for update;
 if not found or private.attendance_v2_privilege_lock_session() is not true then return null;end if;
 perform 1 from public.profiles where id=auth.uid() and last_organization_id=p_org and deleted_at is null for share;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_self_read_grants g join private.attendance_v2_office_controls o on o.organization_id=g.organization_id
  where g.organization_id=p_org and g.actor_id=c.actor_id for share of g,o;
 perform 1 from public.organization_members m join auth.users u on u.id=m.user_id
  where m.organization_id=p_org and m.user_id in (c.reviewer,c.actor_id) order by m.user_id for share of m,u;
 if private.attendance_v2_workflow_current(c) is not true then return null;end if;
 own:=auth.uid()=c.actor_id;
 select coalesce(max(case action when 'cancel' then 4 when 'reject' then 3 when 'approve' then 2 else 1 end),0)::text
  into phase from private.attendance_v2_workflow_events where ticket=c.ticket;
 phase:=case phase when '4' then 'cancel' when '3' then 'reject' when '2' then 'approve' when '1' then 'submit'
  when '0' then case when c.purpose='gross_lines' then 'prepared' else 'draft' end end;
 if (phase='draft' and not own) or (own and c.purpose='gross_lines') then return null;end if;
 if p_action<>'read' then
  if not ((own and phase='draft' and p_action='submit')
   or (not own and phase in ('prepared','submit') and p_action in ('approve','reject'))
   or (not own and phase='approve' and p_action='cancel')) then return null;end if;
  insert into private.attendance_v2_workflow_events(ticket,actor_id,action)
   values(c.ticket,auth.uid(),p_action) returning event_id into event;
  if p_action='approve' and not exists(select from private.attendance_v2_workflow_applied where ticket=c.ticket and approval=event)
    then raise exception 'missing source';end if;
  if p_action='cancel' then
   insert into private.attendance_v2_comparison_cancellations(source_version,cancellation_basis) values(c.source_version,event);
  end if;
  phase:=p_action;
 end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(p_org,auth.uid(),'attendance_v2.workflow.'||p_action,'attendance_v2_workflow_case',c.ticket::text,'success');
 if private.attendance_v2_workflow_current(c) is not true then raise exception using errcode='40001',message='authorization changed';end if;
 return jsonb_build_object('day',c.effective_day,'purpose',c.purpose,'phase',phase,'own',own,'figures',(select figures from private.attendance_v2_workflow_details where ticket=c.ticket));
end$$;

create or replace function public.list_attendance_v2_workflow(p_org uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare r record; item jsonb; rows_json jsonb:='[]'::jsonb; deadline timestamptz:='infinity'::timestamptz;
begin
 if private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 for r in select ticket,expires_at from private.attendance_v2_workflow_cases
  where organization_id=p_org and auth.uid() in (actor_id,reviewer) and expires_at>clock_timestamp()
   and not exists(select from private.attendance_v2_workflow_events e where e.ticket=attendance_v2_workflow_cases.ticket and e.action in ('reject','cancel'))
   and not exists(select from private.attendance_v2_workflow_revocations v where v.ticket=attendance_v2_workflow_cases.ticket)
  order by ticket limit 20
 loop
  item:=public.attendance_v2_workflow(p_org,r.ticket,'read');
  if item is not null then
   rows_json:=rows_json||jsonb_build_array((item-'figures')||jsonb_build_object('ticket',r.ticket));
   deadline:=least(deadline,r.expires_at);
  end if;
 end loop;
 if deadline<=clock_timestamp() or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 return rows_json;
end$$;
revoke all on function public.attendance_v2_workflow(uuid,uuid,text),public.list_attendance_v2_workflow(uuid)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.attendance_v2_workflow(uuid,uuid,text),public.list_attendance_v2_workflow(uuid) to authenticated;
