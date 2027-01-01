-- #285. A soft deletion also removes the employee from authorized history
-- readers. Keep an established record reachable via the roster's ordinary
-- archive, without minting a last day, an identity or an extra approval.
create function private.preserve_staff_history()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select from private.attendance_period_closes
       where (organization_id,staff_id)=(old.organization_id,old.id))
    or exists(select from private.attendance_work_events
       where (organization_id,staff_id)=(old.organization_id,old.id))
    or exists(select from private.attendance_work_leave_grants
       where (organization_id,staff_id)=(old.organization_id,old.id))
    or exists(select from private.attendance_work_claims
       where (organization_id,staff_id)=(old.organization_id,old.id))
    or exists(select from private.attendance_internal_reviews
       where (organization_id,staff_id)=(old.organization_id,old.id))
    or exists(select from private.attendance_v2_statements d
       where d.organization_id=old.organization_id and private.payroll_statement_staff(d)=old.id) then
    raise exception 'staff_history_requires_archive' using errcode='P0285';
  end if;
  return new;
end $$;

revoke all on function private.preserve_staff_history() from public,anon,authenticated,service_role,mcp_import;

create trigger preserve_staff_history before update of deleted_at on public.staffs
  for each row when (old.deleted_at is null and new.deleted_at is not null)
  execute function private.preserve_staff_history();
