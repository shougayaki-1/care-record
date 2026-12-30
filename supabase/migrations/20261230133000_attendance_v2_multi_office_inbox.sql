-- Refresh only the explicitly assigned day. An unapproved revision is held
-- by the current-source reader. Approval never issues a new permit.
create index attendance_v2_multi_office_task_reviewer on private.attendance_v2_multi_office_tasks(reviewer,work_date,case_id);
create function private.attendance_v2_refresh_assigned_day()
returns trigger language plpgsql security invoker set search_path='' as $$
declare s private.attendance_v2_manual_initial_submissions%rowtype;
 c private.attendance_v2_month_close_cases%rowtype; t private.attendance_v2_multi_office_tasks%rowtype;
 src jsonb; head bigint; v bigint;
begin
 select * into strict s from private.attendance_v2_manual_initial_submissions where revision=new.initial_revision;
 for t in select a.* from private.attendance_v2_multi_office_tasks a
  join private.attendance_v2_month_close_cases b using(case_id)
  where (b.employer_id,b.worker_id,a.work_date)=(s.employer_id,s.worker_id,s.work_date)
   and b.expires_at>clock_timestamp() order by a.case_id
 loop
  select * into strict c from private.attendance_v2_month_close_cases where case_id=t.case_id;
  perform 1 from private.attendance_v2_identity_employers where employer_id=c.employer_id for no key update;
  src:=private.attendance_v2_multi_office_sources(c.organization_id,c.employer_id,c.worker_id,t.work_date);
  if private.attendance_v2_multi_office_authority(c,t,src) is not true then continue;end if;
  select version into head from private.attendance_v2_multi_office_days
   where (organization_id,employer_id,worker_id,work_date)=(c.organization_id,c.employer_id,c.worker_id,t.work_date)
   order by version desc limit 1;
  v:=private.attendance_v2_refresh_multi_office_day(c.organization_id,c.employer_id,c.worker_id,t.work_date,head,src);
  if v is null then continue;end if;
  insert into private.attendance_v2_multi_office_revocations(decision_id)
   select p.decision_id from private.attendance_v2_multi_office_permits p
    join private.attendance_v2_multi_office_days d on d.version=p.result_version
   where p.case_id=c.case_id and d.work_date=t.work_date and d.version<>v
    and not exists(select from private.attendance_v2_multi_office_revocations r where r.decision_id=p.decision_id);
 end loop;
 return new;
end$$;
revoke all on function private.attendance_v2_refresh_assigned_day() from public,anon,authenticated,service_role,mcp_import;
create trigger refresh_multi_office_day after insert on private.attendance_v2_manual_revision_events
 for each row when (new.action='approve') execute function private.attendance_v2_refresh_assigned_day();

create function public.list_attendance_v2_multi_office_tasks(p_org uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare task record; item jsonb; result jsonb:='[]'::jsonb; deadline timestamptz:='infinity'::timestamptz;
begin
 if private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 for task in select t.task_id,c.expires_at from private.attendance_v2_multi_office_tasks t
  join private.attendance_v2_month_close_cases c using(case_id)
  where t.reviewer=auth.uid() and c.organization_id=p_org and c.expires_at>clock_timestamp()
  order by c.employer_id,t.work_date desc,t.task_id limit 10
 loop
  item:=public.review_attendance_v2_multi_office(p_org,task.task_id,'read','');
  if item is null then continue;end if;
  result:=result||jsonb_build_array(jsonb_build_object('task',task.task_id,'day',item->'day','state',item->'state'));
  deadline:=least(deadline,task.expires_at);
 end loop;
 if deadline<=clock_timestamp() or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 return result;
end$$;
revoke all on function public.list_attendance_v2_multi_office_tasks(uuid) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_multi_office_tasks(uuid) to authenticated;
