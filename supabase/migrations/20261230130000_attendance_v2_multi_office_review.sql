-- A protected employer assignment identifies a single day and the responsible
-- designations. It does not itself authorize the closing operator to read.
create table private.attendance_v2_multi_office_tasks (
 task_id uuid primary key default gen_random_uuid(),
 case_id uuid not null references private.attendance_v2_month_close_cases(case_id),
 work_date date not null,
 reviewer uuid not null references auth.users(id),
 designations bigint[] not null check(cardinality(designations)>=2),
 unique(case_id,work_date)
);
alter table private.attendance_v2_multi_office_tasks enable row level security;
alter table private.attendance_v2_multi_office_tasks force row level security;
revoke all on private.attendance_v2_multi_office_tasks from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_task before update or delete or truncate on private.attendance_v2_multi_office_tasks
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_multi_office_authority(
 c private.attendance_v2_month_close_cases,t private.attendance_v2_multi_office_tasks,src jsonb
) returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare a jsonb; e private.attendance_v2_privilege_events%rowtype; target private.attendance_v2_privilege_events%rowtype;
 at_time timestamptz:=clock_timestamp(); person uuid;
begin
 if src is null or jsonb_array_length(src)<>cardinality(t.designations)
  or t.case_id<>c.case_id or t.work_date<c.period_start or t.work_date>=c.period_start+interval '1 month'
  or c.expires_at<=at_time or c.operator_id=t.reviewer then return false;end if;
 target:=private.attendance_v2_privilege_current_event(c.read_grant,at_time);
 if target.holder_actor_id is distinct from c.operator_id or target.subject_person_id is null
  or (private.attendance_v2_privilege_current_event(c.finalize_grant,at_time)).holder_actor_id is distinct from c.operator_id
  or private.attendance_v2_ordinary_active_member(c.organization_id,c.operator_id,at_time) is not true
  or exists(select from private.attendance_v2_month_close_artifacts where case_id=c.case_id) then return false;end if;
 for a in select value from jsonb_array_elements(src) loop
  select x.* into strict e from private.attendance_v2_privilege_events x
   join private.attendance_v2_privilege_bindings b on b.version=x.binding_version
   where x.version=any(t.designations) and x.kind='responsible' and x.holder_actor_id=t.reviewer
    and (x.organization_id,x.employer_id,x.mode_version)=((a->>'organization')::uuid,c.employer_id,(a->>'mode')::bigint)
    and (b.organization_id,b.employer_id,b.office_id,b.staff_id,b.binding_kind)=
        (x.organization_id,c.employer_id,(a->>'office')::uuid,c.worker_id,'worker')
    and x.scope_from<=t.work_date and x.scope_until>t.work_date
    and b.valid_from<=t.work_date and b.valid_until>t.work_date
    and (private.attendance_v2_privilege_current_event(x.version,at_time)).version=x.version
    and private.attendance_v2_privilege_binding_is_current(b.version,at_time)
    and private.attendance_v2_privilege_actor_is_current(x.employer_id,x.holder_staff_id,x.holder_actor_id,
      x.holder_person_id,x.holder_account_version,x.holder_authority_version,x.holder_incident_version,at_time)
    and private.attendance_v2_ordinary_active_member(x.organization_id,t.reviewer,at_time);
  if e.holder_person_id in (target.holder_person_id,target.subject_person_id)
   or (person is not null and person<>e.holder_person_id) then return false;end if;
  person:=e.holder_person_id;
 end loop;
 return person is not null;
exception when no_data_found or too_many_rows then return false;
end$$;
revoke all on function private.attendance_v2_multi_office_authority(private.attendance_v2_month_close_cases,private.attendance_v2_multi_office_tasks,jsonb)
 from public,anon,authenticated,service_role,mcp_import;

-- Recompute under the same employer lock as the native approval writer.
-- Only a read of the assigned review task can create a new candidate.
create function public.review_attendance_v2_multi_office(p_org uuid,p_task uuid,p_action text,p_expected text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare t private.attendance_v2_multi_office_tasks%rowtype; c private.attendance_v2_month_close_cases%rowtype;
 src jsonb; head bigint; v bigint; permit uuid; state text;
begin
 if p_action is null or p_action not in ('read','allow','revoke') or p_expected is null
  or current_setting('transaction_isolation')<>'read committed'
  or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 select * into t from private.attendance_v2_multi_office_tasks where task_id=p_task and reviewer=auth.uid();
 if not found then return null;end if;
 select * into c from private.attendance_v2_month_close_cases where case_id=t.case_id and organization_id=p_org;
 if not found or c.expires_at<=clock_timestamp() then return null;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=c.employer_id for no key update;
 if not found or private.attendance_v2_privilege_lock_session() is not true then return null;end if;
 perform 1 from public.profiles where id=t.reviewer and last_organization_id=p_org and deleted_at is null for share;
 if not found then return null;end if;
 src:=private.attendance_v2_multi_office_sources(p_org,c.employer_id,c.worker_id,t.work_date);
 if private.attendance_v2_multi_office_authority(c,t,src) is not true then return null;end if;
 select version into head from private.attendance_v2_multi_office_days
  where (organization_id,employer_id,worker_id,work_date)=(p_org,c.employer_id,c.worker_id,t.work_date)
  order by version desc limit 1;
 v:=head;
 if p_action='read' then
  v:=private.attendance_v2_refresh_multi_office_day(p_org,c.employer_id,c.worker_id,t.work_date,head,src);
  if v is null then return null;end if;
  insert into private.attendance_v2_multi_office_revocations(decision_id)
   select p.decision_id from private.attendance_v2_multi_office_permits p
   join private.attendance_v2_multi_office_days d on d.version=p.result_version
   where p.case_id=c.case_id and d.work_date=t.work_date and d.version<>v
    and not exists(select from private.attendance_v2_multi_office_revocations r where r.decision_id=p.decision_id);
 elsif v is null or p_expected<>v::text or
  private.attendance_v2_current_multi_office_seconds(p_org,c.employer_id,c.worker_id,t.work_date,v) is null then return null;
 end if;
 select decision_id into permit from private.attendance_v2_multi_office_permits where case_id=c.case_id and result_version=v;
 state:=case when permit is null then 'pending' when exists(select from private.attendance_v2_multi_office_revocations
  where decision_id=permit) then 'revoked' else 'allowed' end;
 if p_action='allow' and state='pending' then
  insert into private.attendance_v2_multi_office_permits values(gen_random_uuid(),c.case_id,v,c.expires_at);
  state:='allowed';
 elsif p_action='revoke' and state='allowed' then
  insert into private.attendance_v2_multi_office_revocations(decision_id) values(permit);
  state:='revoked';
 elsif p_action<>'read' then return null;
 end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(p_org,t.reviewer,'attendance_v2.multi_office.review','attendance_v2_multi_office_task',t.task_id::text,'success');
 if private.attendance_v2_privilege_session_at(clock_timestamp()) is not true
  or private.attendance_v2_multi_office_authority(c,t,src) is not true or c.expires_at<=clock_timestamp()
  or src is distinct from private.attendance_v2_multi_office_sources(p_org,c.employer_id,c.worker_id,t.work_date)
  then raise exception using errcode='40001',message='review changed';end if;
 return jsonb_build_object('day',t.work_date,'office',c.office_label,'state',state,'version',v::text,'expires',c.expires_at);
end$$;
revoke all on function public.review_attendance_v2_multi_office(uuid,uuid,text,text) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.review_attendance_v2_multi_office(uuid,uuid,text,text) to authenticated;

-- Recheck both responsible designations before every disclosure.
create or replace function public.read_attendance_v2_multi_office_totals(p_organization_id uuid,p_case_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare c private.attendance_v2_month_close_cases%rowtype; r record; seconds integer;
 result jsonb:='[]'::jsonb; deadline timestamptz; pin jsonb;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
   or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 select * into c from private.attendance_v2_month_close_cases
  where (organization_id,case_id,operator_id)=(p_organization_id,p_case_id,auth.uid()) and expires_at>clock_timestamp();
 if not found or not exists(select from private.attendance_v2_multi_office_permits where case_id=c.case_id) then return null;end if;
 pin:=private.attendance_v2_month_close_grants(c);
 if pin is null then return null;end if;
 deadline:=c.expires_at;
 for r in select p.decision_id,p.expires_at,d.work_date,d.version,d.sources
  from private.attendance_v2_multi_office_permits p join private.attendance_v2_multi_office_days d on d.version=p.result_version
  where p.case_id=c.case_id and p.expires_at>clock_timestamp()
    and not exists(select from private.attendance_v2_multi_office_revocations v where v.decision_id=p.decision_id)
  order by d.work_date,d.version limit 32 for share of p
 loop
  if exists(select from private.attendance_v2_multi_office_revocations v where v.decision_id=r.decision_id)
    then return null;end if;
  if exists(select from private.attendance_v2_multi_office_tasks t
   where t.case_id=c.case_id and t.work_date=r.work_date
    and private.attendance_v2_multi_office_authority(c,t,r.sources) is not true) then return null;end if;
  seconds:=private.attendance_v2_current_multi_office_seconds(c.organization_id,c.employer_id,c.worker_id,r.work_date,r.version);
  if seconds is null then return null;end if;
  deadline:=least(deadline,r.expires_at);
  result:=result||jsonb_build_array(jsonb_build_object('day',r.work_date,'workedSeconds',seconds));
 end loop;
 if jsonb_array_length(result) not between 1 and 31 or deadline<=clock_timestamp()
  or exists(select from private.attendance_v2_month_close_artifacts a where a.case_id=c.case_id)
  or private.attendance_v2_month_close_grants(c) is distinct from pin then return null;end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(c.organization_id,auth.uid(),'attendance_v2.multi_office.read','attendance_v2_month_close_case',c.case_id::text,'success');
 if deadline<=clock_timestamp() then raise exception using errcode='40001',message='expired';end if;
 return result;
end$$;
revoke all on function public.read_attendance_v2_multi_office_totals(uuid,uuid) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_multi_office_totals(uuid,uuid) to authenticated;
