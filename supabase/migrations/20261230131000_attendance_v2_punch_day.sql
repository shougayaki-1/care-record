-- Retain time and stable event identity for all four transitions.
alter table private.attendance_v2_punch_receipts drop constraint attendance_v2_punch_receipts_kind_check,
 add constraint attendance_v2_punch_receipts_kind_check check(kind in ('clock_in','clock_out','break_start','break_end'));
create index attendance_v2_own_punch_day on private.attendance_v2_punch_receipts(organization_id,actor_id,occurred_ms);

create or replace function private.attendance_v2_store_punch(
 p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_actor uuid,p_assignment bigint,p_mode bigint,
 p_event uuid,p_kind text,p_occurred_ms bigint
) returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_punch_receipts%rowtype;
begin
 if pg_catalog.current_setting('transaction_isolation') <> 'read committed'
   or p_kind is null or p_kind not in ('clock_in','clock_out','break_start','break_end')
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

create function public.read_attendance_v2_punch_day(p_org uuid,p_mode bigint,p_grant bigint,p_decision uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare g private.attendance_v2_punch_permits%rowtype; t timestamptz:=clock_timestamp();
 start_ms bigint; rows_json jsonb;
begin
 g:=private.attendance_v2_check_punch_permit(p_org,p_mode,p_grant,t);
 if p_decision is null or g.decision_id is distinct from p_decision then return null;end if;
 start_ms:=extract(epoch from ((t at time zone 'Asia/Tokyo')::date::timestamp at time zone 'Asia/Tokyo'))::bigint*1000;
 select coalesce(jsonb_agg(jsonb_build_object('kind',r.kind,'occurredAtMs',r.occurred_ms,
  'syncedAtMs',r.accepted_ms) order by r.occurred_ms,r.accepted_ms),'[]'::jsonb) into rows_json
 from (select kind,occurred_ms,accepted_ms from private.attendance_v2_punch_receipts
   where (organization_id,actor_id,employer_id,office_id,worker_id,assignment_version,mode_version)
    =(p_org,auth.uid(),g.employer_id,g.office_id,g.worker_id,g.assignment_version,p_mode)
    and occurred_ms>=start_ms and occurred_ms<start_ms+86400000
    and to_timestamp(occurred_ms/1000.0)>=g.valid_from and to_timestamp(occurred_ms/1000.0)<g.expires_at
   limit 101) r;
 if jsonb_array_length(rows_json)>100 then return null;end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(p_org,auth.uid(),'attendance_v2.punch.read','attendance_v2_punch_permit',p_decision::text,'success');
 if private.attendance_v2_check_punch_permit(p_org,p_mode,p_grant,clock_timestamp()) is distinct from g then
  raise exception using errcode='40001',message='selection changed';end if;
 return rows_json;
end$$;
revoke all on function public.read_attendance_v2_punch_day(uuid,bigint,bigint,uuid) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_punch_day(uuid,bigint,bigint,uuid) to authenticated;
