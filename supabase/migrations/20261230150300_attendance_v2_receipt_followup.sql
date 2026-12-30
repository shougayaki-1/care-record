-- #455 already records every native actual revision in the same transaction.
-- Link the whole stream, including a second correction after disclosure stops.
-- Keep the source key in its original type (a non-work withdrawal is a UUID).
create table private.attendance_v2_workflow_receipts (
  ticket uuid not null references private.attendance_v2_workflow_cases(ticket),
  source_kind text not null,
  source_key text not null,
  primary key(ticket,source_kind,source_key),
  foreign key(source_kind,source_key) references private.attendance_v2_actual_change_receipts(source_kind,source_key)
);
alter table private.attendance_v2_workflow_receipts enable row level security;
alter table private.attendance_v2_workflow_receipts force row level security;
revoke all on private.attendance_v2_workflow_receipts from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_workflow_receipts before update or delete or truncate on private.attendance_v2_workflow_receipts
  for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_link_workflow_receipt()
returns trigger language plpgsql security invoker set search_path='' as $$
declare
  chosen uuid;
  first_day date:=date_trunc('month',new.work_date::timestamp)::date;
begin
  -- Lock the same case as a concurrent reviewer. Keep the second observation
  -- only while the original mandate is current. Never extend its lifetime.
  for chosen in
    select c.ticket from private.attendance_v2_workflow_cases c
    join private.attendance_v2_office_controls o on o.organization_id=c.organization_id
    where (c.organization_id,c.employer_id,c.worker_id,c.mode_version)
       =(new.organization_id,new.employer_id,new.worker_id,new.mode_version)
      and o.mode='formal' and o.state_version=c.mode_version
      and c.effective_day>=first_day and c.effective_day<first_day+interval '1 month'
      and (c.purpose in ('gross_lines','work_limit') or
        (c.effective_day=new.work_date and (c.purpose='leave_effect' or
         (c.purpose='visit_comparison' and new.source_kind in ('visit-declaration','visit-review')))))
      and c.expires_at>clock_timestamp()
      and not exists(select from private.attendance_v2_workflow_events e where e.ticket=c.ticket and e.action in ('cancel','reject'))
      and (not exists(select from private.attendance_v2_workflow_revocations v where v.ticket=c.ticket)
        or exists(select from private.attendance_v2_reassessment a where a.ticket=c.ticket)
        or exists(select from private.attendance_v2_workflow_receipts old where old.ticket=c.ticket))
    order by c.ticket for update of c
  loop
    insert into private.attendance_v2_workflow_receipts values(chosen,new.source_kind,new.source_key)
      on conflict do nothing;
    -- New submissions, non-work changes and reviewer decisions can invalidate
    -- an existing result before a replacement approval is available.
    if new.source_kind not in ('visit-declaration','manual-initial-review','manual-revision') then
      insert into private.attendance_v2_workflow_revocations(ticket) values(chosen) on conflict do nothing;
    end if;
  end loop;
  return new;
end$$;
revoke all on function private.attendance_v2_link_workflow_receipt() from public,anon,authenticated,service_role,mcp_import;
create trigger link_workflow_receipt after insert on private.attendance_v2_actual_change_receipts
  for each row execute function private.attendance_v2_link_workflow_receipt();
