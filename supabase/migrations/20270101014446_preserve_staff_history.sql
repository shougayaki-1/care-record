-- #285. A soft deletion also removes the employee from authorized history
-- readers. Keep an established record reachable via the roster's ordinary
-- archive, without minting a last day, an identity or an extra approval.
create function private.preserve_staff_history()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform private.attendance_lock_period(old.organization_id,old.id);
  -- The ordinary sources exist independently of the first close. Match
  -- the actual provider and the client's office, not the report author.
  if exists(select from public.internal_work_records i
       where (i.organization_id,i.staff_id)=(old.organization_id,old.id) and i.deleted_at is null)
    or exists(select from public.report_actual_staffs a
       join public.reports r on r.id=a.report_id
       join public.clients c on c.id=r.client_id
       where a.staff_id=old.id and c.organization_id=old.organization_id
         and r.deleted_at is null and r.status<>'draft')
    or exists(select from private.attendance_period_closes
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

-- The ordinary writers validate the provider before saving. Recheck after
-- attendance_assignment_changed / attendance_internal_changed have taken
-- the same period lock as removal. A concurrent removal may have committed
-- between the original validation and the lock. Do not take a staff row
-- lock here (the roster writer already holds it before the period lock).
create function private.check_saved_provider()
returns trigger language plpgsql security definer set search_path='' as $$
declare org uuid;
begin
  if tg_table_name='internal_work_records' then
    org:=new.organization_id;
  else
    select c.organization_id into org from public.reports r join public.clients c on c.id=r.client_id
      where r.id=new.report_id;
  end if;
  if not exists(select from public.staffs where (organization_id,id)=(org,new.staff_id) and deleted_at is null) then
    if tg_table_name='internal_work_records' then
      raise exception 'staff_not_found' using errcode='42501';
    end if;
    raise exception 'invalid_actual_staff';
  end if;
  return null;
end $$;
revoke all on function private.check_saved_provider() from public,anon,authenticated,service_role,mcp_import;

create trigger verify_internal_provider after insert or update of staff_id on public.internal_work_records
  for each row execute function private.check_saved_provider();
create trigger verify_visit_provider after insert or update of staff_id on public.report_actual_staffs
  for each row execute function private.check_saved_provider();

-- A normal UPDATE cannot return a row hidden by the restrictive "Hide
-- deleted staffs" SELECT policy. Keep both tenant and visibility policies.
-- The same management permission and live session are required inside this
-- one-way, narrowly scoped transition. Never expose the hidden row.
create function public.soft_delete_staff_authorized(p_organization_id uuid,p_staff_id uuid,p_reason text)
returns void language plpgsql volatile security definer set search_path='' as $$
declare
  years integer;
  removed_at timestamptz;
  deadline timestamptz;
begin
  perform private.attendance_actor(p_organization_id);
  if private.has_management_permission(p_organization_id,auth.uid(),'staffs') is not true then
    raise exception 'staff_denied' using errcode='42501';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) not between 2 and 500 then
    raise exception 'invalid_request' using errcode='22023';
  end if;
  -- No key changes. Keep FK checks compatible when the source writer
  -- already owns the period lock while we wait for its transaction.
  perform 1 from public.staffs where (organization_id,id)=(p_organization_id,p_staff_id)
    and deleted_at is null for no key update;
  if not found or private.has_management_permission(p_organization_id,auth.uid(),'staffs') is not true
      or private.is_session_active_at_write() is not true then
    raise exception 'staff_denied' using errcode='42501';
  end if;
  -- Preserve the roster's configured retention. A longer, staff-specific
  -- policy or an existing hold must never be shortened by the transition.
  select greatest(o.retention_years,r.retention_years) into years
    from public.organizations o left join public.retention_policies r
      on r.organization_id=o.id and r.resource_type='staff'
    where o.id=p_organization_id and o.deleted_at is null;
  if years is null or years<1 then raise exception 'retention_policy_missing' using errcode='22023'; end if;
  removed_at:=clock_timestamp();
  update public.staffs set deleted_at=removed_at,deleted_by=auth.uid(),deletion_reason=btrim(p_reason),
    retention_until=greatest(retention_until,removed_at+make_interval(years=>years))
    where (organization_id,id)=(p_organization_id,p_staff_id) and deleted_at is null
    returning retention_until into deadline;
  if not found or private.is_session_active_at_write() is not true
      or private.has_management_permission(p_organization_id,auth.uid(),'staffs') is not true then
    raise exception 'staff_denied' using errcode='42501';
  end if;
  insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,session_id,outcome,details)
    values(p_organization_id,auth.uid(),'staff.retention_started','staff',p_staff_id::text,auth.jwt()->>'session_id',
      'success',jsonb_build_object('retentionUntil',deadline));
end $$;
revoke all on function public.soft_delete_staff_authorized(uuid,uuid,text) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.soft_delete_staff_authorized(uuid,uuid,text) to authenticated;
