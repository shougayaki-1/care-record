-- #285 / #292. A seal is evidence about one worker. Neither a new user of
-- the same roster row nor a replacement membership inherits that evidence.
-- Never infer a recipient for records for which the original link is unknown.
alter table private.attendance_period_closes
  add column own_recipient uuid,
  add column own_membership uuid,
  add column own_binding bigint;

create function private.attendance_capture_close_recipient()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  select s.user_id,m.id,coalesce((select max(b.version) from private.attendance_account_bindings b
        where (b.organization_id,b.staff_id)=(s.organization_id,s.id)),0)
    into new.own_recipient,new.own_membership,new.own_binding
  from public.staffs s join public.organization_members m
    on (m.organization_id,m.user_id)=(s.organization_id,s.user_id)
  where (s.organization_id,s.id)=(new.organization_id,new.staff_id)
    and s.deleted_at is null and s.archived_at is null
    and private.attendance_payee(s.organization_id,s.id,new.period_start,new.period_end)=s.user_id;
  return new;
end $$;
revoke all on function private.attendance_capture_close_recipient() from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_capture_close_recipient before insert on private.attendance_period_closes
  for each row execute function private.attendance_capture_close_recipient();

-- Historical evidence remains behind its original holder, issuer, person,
-- assignment, employer, grant and incident checks. #311's stopped reader
-- admits only the immediately preceding formal generation. #291's active
-- reader verifies the matching receipt and reopening. Neither exposes hours
-- or internal identifiers here. Do not grant any prior Web RPC again.
create function private.attendance_own_archived_closes(p_org uuid,p_staff uuid,p_before date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare
  office_mode text; months jsonb; result jsonb:='[]'::jsonb; proof jsonb; state text;
  d date; finish date; t timestamptz:=clock_timestamp();
begin
  select mode into office_mode from private.attendance_v2_office_controls
   where organization_id=p_org and mode in ('normal-stop','formal') for share;
  if not found or not exists(select from public.profiles where id=auth.uid() and last_organization_id=p_org)
     or exists(select from private.attendance_account_bindings
       where (organization_id,staff_id)=(p_org,p_staff) and not initial_assignment)
     or not private.attendance_v2_manual_initial_session_at(t) then return result; end if;
  if office_mode='normal-stop' then
    months:=private.attendance_v2_stopped_months(p_org,auth.uid(),t);
    select coalesce(jsonb_agg(row_data order by month_day desc),'[]'::jsonb) into result from (
      select jsonb_build_object('month',x.month,'reopened',x.reopened) row_data,x.month month_day
      from jsonb_to_recordset(months) x(month date,reopened boolean)
      where (p_before is null or x.month<p_before)
        and private.attendance_payee(p_org,p_staff,x.month,(x.month+interval '1 month')::date)=auth.uid()
      order by x.month desc limit 13
    ) permitted;
  else
    for d in
      select distinct a.period_start from private.attendance_v2_month_close_artifacts a
      join private.attendance_v2_month_close_cases c using(case_id)
      join private.attendance_v2_privilege_bindings b on b.version=c.binding_version
      join private.attendance_v2_identity_revisions v on v.version=b.assignment_version
      where (a.organization_id,v.legacy_staff_id)=(p_org,p_staff)
        and a.period_end_exclusive<=(t at time zone 'Asia/Tokyo')::date
        and (p_before is null or a.period_start<p_before)
      order by a.period_start desc
    loop
      finish:=(d+interval '1 month')::date;
      proof:=private.attendance_v2_self_verified_authority(p_org,d);
      if proof->>'legacyStaff' is distinct from p_staff::text
        or private.attendance_payee(p_org,p_staff,d,finish) is distinct from auth.uid() then continue; end if;
      state:=private.attendance_v2_own_month_closure_state(p_org,(proof->>'employer')::uuid,
        (proof->>'office')::uuid,(proof->>'worker')::uuid,d,finish,(proof->>'modeVersion')::bigint,
        (proof#>>'{authorization,bindingVersion}')::bigint);
      if state in ('current','reopened','retained-unverified') then
        result:=result||jsonb_build_array(jsonb_build_object('month',d,'reopened',state='reopened'));
        exit when jsonb_array_length(result)=13;
      end if;
    end loop;
  end if;
  return result;
end $$;
revoke all on function private.attendance_own_archived_closes(uuid,uuid,date)
 from public,anon,authenticated,service_role,mcp_import;

create function public.read_attendance_own_closes(p_org uuid,p_before date default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
  actor public.organization_members; staff uuid; binding bigint; prior jsonb; result jsonb;
begin
  actor:=private.attendance_actor(p_org);
  if auth.role() is distinct from 'authenticated' then raise exception 'attendance_denied' using errcode='42501'; end if;
  if p_before is not null and not isfinite(p_before) then raise exception 'invalid_date' using errcode='22023'; end if;
  select s.id into strict staff from public.staffs s
    where (s.organization_id,s.user_id)=(p_org,actor.user_id) and s.deleted_at is null and s.archived_at is null
    for share;
  if private.attendance_can(p_org,staff,'own') is not true then
    raise exception 'attendance_denied' using errcode='42501'; end if;
  select coalesce(max(b.version),0) into binding from private.attendance_account_bindings b
    where (b.organization_id,b.staff_id)=(p_org,staff);
  prior:=private.attendance_own_archived_closes(p_org,staff,p_before);
  -- Paginate by period start so an earlier seal and its corrections stay
  -- together. Keep only local time from the immutable seal, never today's
  -- recalculation, another office's time or the manager's private reason.
  with eligible as materialized (
    select h.period_start,h.period_end,h.result_version,h.sealed_at,h.close_id
    from private.attendance_period_closes h
    where (h.organization_id,h.staff_id,h.own_recipient,h.own_membership,h.own_binding)
      =(p_org,staff,actor.user_id,actor.id,binding) and (p_before is null or h.period_start<p_before)
      and private.attendance_payee(p_org,staff,h.period_start,h.period_end)=actor.user_id
      -- Recheck any protected employment against the person and employer
      -- actually sealed on each day, including a transfer inside the period.
      and (not exists(select from private.attendance_v2_identity_revisions r
          where r.kind='assignment' and (r.organization_id,r.legacy_staff_id)=(p_org,staff))
        or not exists(
          select from jsonb_array_elements(h.evidence) d
          cross join lateral (select private.attendance_staff_scope(p_org,staff,(d->>'workDate')::date) s offset 0) current_scope
          where current_scope.s->>'eligible' is distinct from 'true'
            or current_scope.s->>'assignmentVersion' is null or d#>>'{scope,assignmentVersion}' is null
            or (current_scope.s->>'workerId',current_scope.s->>'employerId')
              is distinct from (d#>>'{scope,workerId}',d#>>'{scope,employerId}')))
  ), days as materialized (
    select distinct period_start from eligible
    union select (x->>'month')::date from jsonb_array_elements(prior) x
    order by 1 desc limit 13
  ), page as materialized (select period_start from days order by period_start desc limit 12),
  seals as (
    select e.period_start, e.result_version, jsonb_build_object(
       'start',e.period_start,'end',e.period_end,'sealedAt',e.sealed_at,
       'revision',row_number() over(partition by e.period_start,e.period_end order by e.result_version),
       'workedSeconds',private.attendance_office_totals(h.evidence,h.snapshot)->'workedSeconds') item
    from page join eligible e using(period_start)
    join private.attendance_period_closes h on h.close_id=e.close_id
    union all
    select p.period_start,null,x from page p
      join jsonb_array_elements(prior) x on (x->>'month')::date=p.period_start
  )
  select jsonb_build_object('entries',coalesce(jsonb_agg(item order by period_start desc,result_version desc nulls last),'[]'::jsonb),
    'before',case when (select count(*) from days)>12 then (select min(period_start) from page) end)
    into result from seals;
  if prior is distinct from private.attendance_own_archived_closes(p_org,staff,p_before)
     or private.attendance_can(p_org,staff,'own') is not true then
    raise exception 'attendance_denied' using errcode='42501'; end if;
  return result;
exception when no_data_found or too_many_rows then
  raise exception 'attendance_denied' using errcode='42501';
end $$;
revoke all on function public.read_attendance_own_closes(uuid,date) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_own_closes(uuid,date) to authenticated;
