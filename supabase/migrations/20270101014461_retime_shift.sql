-- #294. The calendar edits an existing assignment. Keep its segment,
-- service, pattern and staff links, and the normal shift notification path.
-- Match calendarRevision.ts, including the full UTC microsecond precision.
create function private.shift_calendar_stamp(p_instant timestamptz)
returns text language sql stable strict security invoker set search_path='' as $$
 select to_char(p_instant at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
$$;
create function private.shift_calendar_revision(p_shift uuid)
returns text language sql stable security invoker set search_path='' as $$
 with evidence as (
   select concat('p|',s.id,'|',s.organization_id,'|',s.client_id,'|',s.status,'|',
      private.shift_calendar_stamp(s.start_at),'|',private.shift_calendar_stamp(s.end_at),'|',
      private.shift_calendar_stamp(s.updated_at)) item
   from public.shifts s where s.id=p_shift
   union all
   select concat('w|',a.staff_id) from public.shift_staffs a where a.shift_id=p_shift
   union all
   select concat('g|',g.id,'|',g.service_type_id,'|',private.shift_calendar_stamp(g.start_at),
      '|',private.shift_calendar_stamp(g.end_at)) from public.shift_segments g where g.shift_id=p_shift
   union all
   select concat('a|',g.id,'|',a.staff_id,'|',a.staff_role_id) from public.shift_segments g
    join public.shift_segment_staffs a on a.segment_id=g.id where g.shift_id=p_shift
 )
 select encode(sha256(convert_to(string_agg(item,E'\n' order by item collate "C"),'UTF8')),'hex') from evidence
$$;
revoke all on function private.shift_calendar_stamp(timestamptz),private.shift_calendar_revision(uuid)
 from public,anon,authenticated,service_role,mcp_import;

create function public.retime_shift_atomic(p_org_id uuid,p_shift_id uuid,
 p_start_at timestamptz,p_end_at timestamptz,p_expected text)
returns uuid language plpgsql volatile security definer set search_path='' set timezone='UTC' as $$
declare
 original public.shifts;
 segment_count int;
 movement interval;
 resize boolean;
begin
 if auth.uid() is null or auth.jwt()->>'client_id' is not null or private.is_session_active_at_write() is not true
    or private.get_member_shift_action_scope(p_org_id,auth.uid(),'edit') is distinct from 'all' then
   raise exception 'shift_denied' using errcode='42501';
 end if;
 select s.* into original from public.shifts s where s.id=p_shift_id and s.organization_id=p_org_id
   and s.deleted_at is null and private.can_access_shift(s.id) for update;
 if not found then raise exception 'shift_denied' using errcode='42501'; end if;
 perform 1 from public.shift_segments where shift_id=p_shift_id order by id for update;
 get diagnostics segment_count=row_count;
 if p_expected is distinct from private.shift_calendar_revision(p_shift_id) then
   raise exception 'shift_changed' using errcode='CR294';
 end if;
 if (isfinite(p_start_at) and isfinite(p_end_at) and p_start_at<p_end_at
   and isfinite(original.start_at) and isfinite(original.end_at) and original.start_at<original.end_at) is not true
   or exists(select from public.shift_segments g where g.shift_id=p_shift_id and
       (g.start_at<original.start_at or g.end_at>original.end_at or g.start_at>=g.end_at))
 then raise exception 'edit_segments' using errcode='CR29A'; end if;
 if (original.start_at,original.end_at)=(p_start_at,p_end_at) then
   raise exception 'shift_unchanged' using errcode='CR294'; end if;

 movement:=p_start_at-original.start_at;
 resize:=p_end_at-original.end_at<>movement;
 if segment_count>0 then
   -- Same restriction as replace_shift_segments: a report's original link
   -- must remain unchanged. The row locks also cover concurrent FK inserts.
   if exists(select from public.reports r join public.shift_segments g on g.id=r.segment_id
      where r.deleted_at is null and g.shift_id=p_shift_id)
   then raise exception 'recorded_segments' using errcode='CR29B'; end if;
   if resize and not (segment_count=1 and exists(select from public.shift_segments g where g.shift_id=p_shift_id
         and (g.start_at,g.end_at)=(original.start_at,original.end_at))) then
     -- A gap or multiple segments makes allocation of a resize ambiguous.
     raise exception 'edit_segments' using errcode='CR29A';
   end if;
 end if;
 -- One command: even SET CONSTRAINTS IMMEDIATE must observe both sides
 -- of a cross-day move when applying limits and issuing notifications.
 with adjusted as (
   update public.shift_segments g set
     start_at=case when resize then p_start_at else g.start_at+movement end,
     end_at=case when resize then p_end_at else g.end_at+movement end,
     updated_at=statement_timestamp() where g.shift_id=p_shift_id returning g.id
 )
 update public.shifts set start_at=p_start_at,end_at=p_end_at,is_modified=true,updated_at=statement_timestamp(),
   google_sync_status='pending_upsert',google_sync_error=null,google_synced_at=null
   where id=p_shift_id and organization_id=p_org_id and deleted_at is null
     and (select count(*) from adjusted)=segment_count;
 if not found or private.is_session_active_at_write() is not true then
   raise exception 'shift_denied' using errcode='42501';
 end if;
 return p_shift_id;
end $$;
revoke all on function public.retime_shift_atomic(uuid,uuid,timestamptz,timestamptz,text)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.retime_shift_atomic(uuid,uuid,timestamptz,timestamptz,text)
 to authenticated;
notify pgrst,'reload schema';
