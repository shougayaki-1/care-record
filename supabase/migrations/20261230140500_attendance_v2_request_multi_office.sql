-- A closing operator can request a review, never select a reviewer or
-- learn whether another office or its sources exist from this response.
create table private.attendance_v2_total_requests (
 case_id uuid not null references private.attendance_v2_month_close_cases(case_id),
 work_date date not null, requested_at timestamptz not null default clock_timestamp(),
 primary key(case_id,work_date)
);
alter table private.attendance_v2_total_requests enable row level security;
alter table private.attendance_v2_total_requests force row level security;
revoke all on private.attendance_v2_total_requests from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_total_requests before update or delete or truncate on private.attendance_v2_total_requests
 for each statement execute function private.attendance_v2_privilege_immutable();

create function public.request_attendance_v2_multi_office(p_org uuid,p_case uuid,p_day date)
returns boolean language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_month_close_cases%rowtype; t private.attendance_v2_multi_office_tasks%rowtype;
 pin jsonb; src jsonb; now_at timestamptz; issuer private.attendance_v2_privilege_events%rowtype;
begin
 if p_day is null or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return false;end if;
 select * into c from private.attendance_v2_month_close_cases
  where (case_id,operator_id,organization_id)=(p_case,auth.uid(),p_org) and expires_at>clock_timestamp()
   and p_day>=period_start and p_day<period_start+interval '1 month';
 if not found then return false;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=c.employer_id for no key update;
 pin:=private.attendance_v2_month_close_grants(c);
 if pin is null or exists(select from private.attendance_v2_month_close_artifacts where case_id=c.case_id)
  then return false;end if;
 insert into private.attendance_v2_total_requests(case_id,work_date) values(c.case_id,p_day) on conflict do nothing;
 if found then
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
   values(p_org,auth.uid(),'attendance_v2.multi_office.request','attendance_v2_month_close_case',p_case::text,'success');
 end if;
 now_at:=clock_timestamp();
 issuer:=private.attendance_v2_privilege_current_event(
  (private.attendance_v2_privilege_current_event(c.read_grant,now_at)).basis_version,now_at);
 if issuer.kind='responsible' and issuer.holder_actor_id<>auth.uid() then
  t.case_id:=c.case_id; t.work_date:=p_day; t.reviewer:=issuer.holder_actor_id;
  src:=private.attendance_v2_multi_office_sources(p_org,c.employer_id,c.worker_id,p_day);
  select array_agg(e.version order by e.organization_id) into t.designations
   from private.attendance_v2_privilege_events e
   join private.attendance_v2_privilege_bindings b on b.version=e.binding_version
   join jsonb_array_elements(src) a on (e.organization_id,b.office_id)=((a->>'organization')::uuid,(a->>'office')::uuid)
   where e.employer_id=c.employer_id and b.staff_id=c.worker_id and b.binding_kind='worker'
    and e.kind='responsible' and e.holder_actor_id=t.reviewer
    and (private.attendance_v2_privilege_current_event(e.version,now_at)).version=e.version;
  if issuer.version=any(t.designations) and private.attendance_v2_multi_office_authority(c,t,src) is true then
   insert into private.attendance_v2_multi_office_tasks(case_id,work_date,reviewer,designations)
    values(c.case_id,p_day,t.reviewer,t.designations) on conflict(case_id,work_date) do nothing;
  end if;
 end if;
 if private.attendance_v2_month_close_grants(c) is distinct from pin or c.expires_at<=clock_timestamp()
  then raise exception using errcode='40001',message='case changed';end if;
 return true;
end$$;
revoke all on function public.request_attendance_v2_multi_office(uuid,uuid,date) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.request_attendance_v2_multi_office(uuid,uuid,date) to authenticated;
