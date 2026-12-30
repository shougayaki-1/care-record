-- #297 internal storage after authenticated selection/assignment checks.
-- No client-provided sync timestamp or coordinates. No time approval.
create table private.attendance_v2_punch_receipts (
  organization_id uuid not null references public.organizations(id),
  employer_id uuid not null, office_id uuid not null, worker_id uuid not null,
  actor_id uuid not null, assignment_version bigint not null check(assignment_version>0),
  mode_version bigint not null check(mode_version>0), event_id uuid not null,
  kind text not null check(kind in ('clock_in','clock_out')),
  occurred_ms bigint not null check(occurred_ms between 0 and 253402300799999),
  accepted_ms bigint not null default floor(extract(epoch from clock_timestamp())*1000)::bigint,
  receipt_id uuid primary key default gen_random_uuid(),
  unique(organization_id,worker_id,event_id)
);
alter table private.attendance_v2_punch_receipts enable row level security;
alter table private.attendance_v2_punch_receipts force row level security;
revoke all on private.attendance_v2_punch_receipts from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_punch_append_only before update or delete or truncate
 on private.attendance_v2_punch_receipts for each statement execute function private.attendance_v2_privilege_immutable();

-- Invoker-only. The caller owns authorization and locks. A conflicting replay
-- never replaces the first accepted event and does not disclose its ID.
create function private.attendance_v2_store_punch(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_actor uuid,p_assignment bigint,p_mode bigint,
 p_event uuid,p_kind text,p_occurred_ms bigint
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_punch_receipts%rowtype;
begin
 if pg_catalog.current_setting('transaction_isolation') <> 'read committed'
   or p_kind is null or p_kind not in ('clock_in','clock_out')
   or p_occurred_ms is null or p_occurred_ms not between 0 and 253402300799999 then return null;end if;
 insert into private.attendance_v2_punch_receipts(organization_id,employer_id,office_id,worker_id,actor_id,
  assignment_version,mode_version,event_id,kind,occurred_ms)
 values(p_org,p_employer,p_office,p_worker,p_actor,p_assignment,p_mode,p_event,p_kind,p_occurred_ms)
 on conflict(organization_id,worker_id,event_id) do nothing returning * into r;
 if found then
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,request_id,outcome)
    values(p_org,p_actor,'attendance_v2.punch.accept','attendance_v2_punch_receipt',r.receipt_id::text,p_event::text,'success');
 else
  select * into r from private.attendance_v2_punch_receipts
   where (organization_id,worker_id,event_id)=(p_org,p_worker,p_event);
  if not found or (r.employer_id,r.office_id,r.actor_id,r.assignment_version,r.mode_version,r.kind,r.occurred_ms)
    is distinct from (p_employer,p_office,p_actor,p_assignment,p_mode,p_kind,p_occurred_ms) then return null;end if;
 end if;
 return pg_catalog.jsonb_build_object('originalRecordId',r.receipt_id,'syncedAtMs',r.accepted_ms,
   'clockReview',case when r.accepted_ms<r.occurred_ms then 'receipt_precedes_punch' end);
end$$;
revoke all on function private.attendance_v2_store_punch(uuid,uuid,uuid,uuid,uuid,bigint,bigint,uuid,text,bigint)
 from public,anon,authenticated,service_role,mcp_import;
