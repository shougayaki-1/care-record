-- #288. Protected intake only. One independent authorization for an exact
-- result and assigned ticket. Closing permission alone never discloses totals.
create table private.attendance_v2_multi_office_permits (
  decision_id uuid primary key,
  case_id uuid not null references private.attendance_v2_month_close_cases(case_id),
  result_version bigint not null references private.attendance_v2_multi_office_days(version),
  expires_at timestamptz not null,
  unique(case_id,result_version)
);
create table private.attendance_v2_multi_office_revocations (
  decision_id uuid primary key references private.attendance_v2_multi_office_permits(decision_id),
  recorded_at timestamptz not null default clock_timestamp()
);
alter table private.attendance_v2_multi_office_permits enable row level security;
alter table private.attendance_v2_multi_office_permits force row level security;
alter table private.attendance_v2_multi_office_revocations enable row level security;
alter table private.attendance_v2_multi_office_revocations force row level security;
revoke all on private.attendance_v2_multi_office_permits,private.attendance_v2_multi_office_revocations
 from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_permit before update or delete or truncate on private.attendance_v2_multi_office_permits
 for each statement execute function private.attendance_v2_privilege_immutable();
create trigger immutable_revocation before update or delete or truncate on private.attendance_v2_multi_office_revocations
 for each statement execute function private.attendance_v2_privilege_immutable();

-- Serialize withdrawal with reads. No runtime role can register a decision.
create function private.attendance_v2_multi_office_decision_audit()
returns trigger language plpgsql security invoker set search_path='' as $$
declare org uuid; op text;
begin
 if tg_table_name='attendance_v2_multi_office_permits' then
  select c.organization_id into strict org from private.attendance_v2_month_close_cases c
   join private.attendance_v2_multi_office_days d on (d.organization_id,d.employer_id,d.worker_id)
    =(c.organization_id,c.employer_id,c.worker_id)
   where c.case_id=new.case_id and d.version=new.result_version
    and d.work_date>=c.period_start and d.work_date<c.period_start+interval '1 month'
    and new.expires_at<=c.expires_at and new.expires_at>clock_timestamp()
    and exists(select from jsonb_array_elements(d.sources) s where
      (s->>'organization',s->>'office',s->>'mode')=(c.organization_id::text,c.office_id::text,c.mode_version::text));
  op:='attendance_v2.multi_office.permit';
 else
  select c.organization_id into strict org from private.attendance_v2_multi_office_permits p
   join private.attendance_v2_month_close_cases c using(case_id)
   where p.decision_id=new.decision_id for update of p;
  op:='attendance_v2.multi_office.revoke';
 end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(org,auth.uid(),op,'attendance_v2_multi_office_permit',new.decision_id::text,'success');
 return new;
end$$;
revoke all on function private.attendance_v2_multi_office_decision_audit() from public,anon,authenticated,service_role,mcp_import;
create trigger permit_audit before insert on private.attendance_v2_multi_office_permits
 for each row execute function private.attendance_v2_multi_office_decision_audit();
create trigger revocation_audit before insert on private.attendance_v2_multi_office_revocations
 for each row execute function private.attendance_v2_multi_office_decision_audit();

create function public.read_attendance_v2_multi_office_totals(p_organization_id uuid,p_case_id uuid)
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
 for r in select p.decision_id,p.expires_at,d.work_date,d.version
  from private.attendance_v2_multi_office_permits p join private.attendance_v2_multi_office_days d on d.version=p.result_version
  where p.case_id=c.case_id and p.expires_at>clock_timestamp()
    and not exists(select from private.attendance_v2_multi_office_revocations v where v.decision_id=p.decision_id)
  order by d.work_date,d.version limit 32 for share of p
 loop
  if exists(select from private.attendance_v2_multi_office_revocations v where v.decision_id=r.decision_id)
    then return null;end if;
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
