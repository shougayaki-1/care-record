-- A recovery request does not amend a receipt, create approved time, or
-- confer approval privileges. Its permit is independent of normal punching.
create table private.attendance_v2_punch_recovery_grants (
 decision_id uuid primary key references private.attendance_v2_punch_permits(decision_id),
 approval_id uuid not null unique, expires_at timestamptz not null check(isfinite(expires_at)), revoked_at timestamptz
);
create table private.attendance_v2_punch_recoveries (
 request_id uuid primary key default gen_random_uuid(),
 decision_id uuid not null references private.attendance_v2_punch_recovery_grants(decision_id),
 kind text not null check(kind in ('clock_in','clock_out','break_start','break_end')),
 occurred_ms bigint not null, reason text not null check(reason in ('missed','duplicate','wrong_time')),
 recorded_at timestamptz not null default clock_timestamp(),
 unique(decision_id,kind,occurred_ms,reason)
);
alter table private.attendance_v2_punch_recovery_grants enable row level security;
alter table private.attendance_v2_punch_recovery_grants force row level security;
revoke all on private.attendance_v2_punch_recovery_grants from public,anon,authenticated,service_role,mcp_import;
alter table private.attendance_v2_punch_recoveries enable row level security;
alter table private.attendance_v2_punch_recoveries force row level security;
revoke all on private.attendance_v2_punch_recoveries from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_punch_recoveries before update or delete or truncate on private.attendance_v2_punch_recoveries
 for each statement execute function private.attendance_v2_privilege_immutable();

create function public.attendance_v2_punch_recovery(p_org uuid,p_mode bigint,p_grant bigint,p_decision uuid,
 p_kind text,p_reason text,p_time bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare g private.attendance_v2_punch_permits%rowtype; v uuid; cutoff timestamptz; rows_json jsonb;
begin
 g:=private.attendance_v2_check_punch_permit(p_org,p_mode,p_grant,clock_timestamp());
 if p_decision is null or g.decision_id is distinct from p_decision then return null;end if;
 select expires_at into cutoff from private.attendance_v2_punch_recovery_grants
  where decision_id=g.decision_id and revoked_at is null and expires_at>clock_timestamp() for share;
 if not found then return null;end if;
 if p_kind<>'read' then
  if p_reason is null or p_reason not in ('missed','duplicate','wrong_time')
   or p_kind not in ('clock_in','clock_out','break_start','break_end') or p_time is null
   or p_time not between 0 and floor(extract(epoch from clock_timestamp())*1000)::bigint
   or private.attendance_v2_check_punch_permit(p_org,p_mode,p_grant,to_timestamp(p_time/1000.0)) is distinct from g
   then return null;end if;
  if p_reason<>'missed' and not exists(select from private.attendance_v2_punch_receipts r
   where (r.organization_id,r.actor_id,r.worker_id,r.office_id,r.employer_id,r.assignment_version,r.mode_version,r.kind,r.occurred_ms)
    =(p_org,g.actor_id,g.worker_id,g.office_id,g.employer_id,g.assignment_version,p_mode,p_kind,p_time))
   then return null;end if;
  insert into private.attendance_v2_punch_recoveries(decision_id,kind,occurred_ms,reason)
   values(p_decision,p_kind,p_time,p_reason) on conflict do nothing returning request_id into v;
  if found then
   insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
   values(p_org,auth.uid(),'attendance_v2.punch.request','attendance_v2_punch_recovery',v::text,'success');
  end if;
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('kind',r.kind,'time',r.occurred_ms,'reason',r.reason)
  order by r.recorded_at desc),'[]'::jsonb) into rows_json from
  (select * from private.attendance_v2_punch_recoveries where decision_id=p_decision order by recorded_at desc limit 10) r;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(p_org,auth.uid(),'attendance_v2.punch.recovery_read','attendance_v2_punch_permit',p_decision::text,'success');
 if private.attendance_v2_check_punch_permit(p_org,p_mode,p_grant,clock_timestamp()) is distinct from g
    or cutoff<=clock_timestamp() then raise exception using errcode='40001',message='permit changed';end if;
 return rows_json;
end$$;
revoke all on function public.attendance_v2_punch_recovery(uuid,bigint,bigint,uuid,text,text,bigint)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.attendance_v2_punch_recovery(uuid,bigint,bigint,uuid,text,text,bigint) to authenticated;
