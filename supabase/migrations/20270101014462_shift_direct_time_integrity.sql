-- A calendar may still be open during the database-first rollout. A direct
-- authenticated time edit updates the parent only. Keep the assignment
-- intervals in that same transaction. RPCs replace or move their own segments
-- as the function owner and must never pass through this adjustment twice.
-- Check the calling role on the trigger, before entering the definer function.
create function private.align_direct_shift_times()
returns trigger language plpgsql volatile security definer set search_path='' set timezone='UTC' as $$
declare
 segment_count int;
 movement interval;
 resize boolean;
 adjusted int;
begin
 if auth.uid() is null or auth.jwt()->>'client_id' is not null or private.is_session_active_at_write() is not true
    or (old.id,old.organization_id) is distinct from (new.id,new.organization_id)
    or private.get_member_shift_action_scope(old.organization_id,auth.uid(),'edit') is distinct from 'all'
    or private.can_access_shift(new.id) is not true then
   raise exception 'shift_denied' using errcode='42501';
 end if;
 if (isfinite(new.start_at) and isfinite(new.end_at) and new.start_at<new.end_at) is not true then
   raise exception 'edit_segments' using errcode='CR29A';
 end if;
 perform 1 from public.shift_segments where shift_id=new.id order by id for update;
 get diagnostics segment_count=row_count;
 if segment_count=0 then return null;end if;
 if exists(select from public.reports r join public.shift_segments g on g.id=r.segment_id
     where r.deleted_at is null and g.shift_id=new.id) then
   raise exception 'recorded_segments' using errcode='CR29B';
 end if;
 if (isfinite(old.start_at) and isfinite(old.end_at) and old.start_at<old.end_at) is not true
    or exists(select from public.shift_segments g where g.shift_id=new.id and
      (g.start_at<old.start_at or g.end_at>old.end_at or g.start_at>=g.end_at))
 then raise exception 'edit_segments' using errcode='CR29A';end if;
 movement:=new.start_at-old.start_at;
 resize:=new.end_at-old.end_at<>movement;
 if resize and not (segment_count=1 and exists(select from public.shift_segments g
     where g.shift_id=new.id and (g.start_at,g.end_at)=(old.start_at,old.end_at))) then
   raise exception 'edit_segments' using errcode='CR29A';
 end if;
 update public.shift_segments g set
   start_at=case when resize then new.start_at else g.start_at+movement end,
   end_at=case when resize then new.end_at else g.end_at+movement end,
   updated_at=statement_timestamp()
 where g.shift_id=new.id;
 get diagnostics adjusted=row_count;
 if adjusted<>segment_count or private.is_session_active_at_write() is not true then
   raise exception 'shift_changed' using errcode='CR294';end if;
 return null;
end $$;
revoke all on function private.align_direct_shift_times() from public,anon,authenticated,service_role,mcp_import;

-- The BEFORE trigger already captured the original state. Run before
-- attendance_shift_enqueue so immediate constraints see the full edit.
create trigger attendance_direct_shift_time
 after update of start_at,end_at on public.shifts
 for each row when (current_user='authenticated' and old.deleted_at is null and new.deleted_at is null
    and (old.start_at,old.end_at) is distinct from (new.start_at,new.end_at))
 execute function private.align_direct_shift_times();

-- Pattern regeneration writes the parent before deciding whether the old
-- service intervals can be replaced. If a report is already linked, keep
-- both times unchanged and report that individual conflict to the batch.
create function private.protect_recorded_shift_times()
returns trigger language plpgsql volatile security definer set search_path='' as $$
begin
 perform 1 from public.shift_segments g where g.shift_id=new.id order by g.id for update;
 if found and exists(select from public.reports r join public.shift_segments g on g.id=r.segment_id
     where r.deleted_at is null and g.shift_id=new.id) then
   raise exception 'recorded_segments' using errcode='CR29B';
 end if;
 return null;
end $$;
revoke all on function private.protect_recorded_shift_times() from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_generated_shift_time
 after update of start_at,end_at on public.shifts
 for each row when (current_user<>'authenticated' and new.is_modified is not true
    and old.deleted_at is null and new.deleted_at is null
    and (old.start_at,old.end_at) is distinct from (new.start_at,new.end_at))
 execute function private.protect_recorded_shift_times();

-- Moving an interval never changes its staff. Rebuilding the same mirror
-- for every time edit emits a spurious removal and reassignment under
-- immediate constraints. Rebuild when segments or their ownership change.
-- Assignment changes retain the separate shift_segment_staffs trigger.
create or replace trigger refresh_shift_staffs_after_segments
 after insert or delete or update of shift_id on public.shift_segments
 for each row execute function public.refresh_shift_staffs_from_trigger();
