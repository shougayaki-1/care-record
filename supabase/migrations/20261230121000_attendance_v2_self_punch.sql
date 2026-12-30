-- Dedicated comparison intake only. No self-read permission can mint a write grant.
create table private.attendance_v2_punch_permits (
 decision_id uuid primary key, organization_id uuid not null references public.organizations(id),
 actor_id uuid not null, worker_id uuid not null, employer_id uuid not null, office_id uuid not null,
 mode_version bigint not null, grant_version bigint not null, assignment_version bigint not null,
 selection_revision bigint not null, selection_head bigint not null, binding_version bigint not null,
 valid_from timestamptz not null, expires_at timestamptz not null, revoked_at timestamptz,
 check(isfinite(valid_from) and isfinite(expires_at) and valid_from<expires_at)
);
alter table private.attendance_v2_punch_permits enable row level security;
alter table private.attendance_v2_punch_permits force row level security;
revoke all on private.attendance_v2_punch_permits from public,anon,authenticated,service_role,mcp_import;

create function private.attendance_v2_check_punch_permit(p_org uuid,p_mode bigint,p_grant bigint,p_time timestamptz)
returns private.attendance_v2_punch_permits language plpgsql volatile security invoker set search_path='' as $$
declare g private.attendance_v2_punch_permits%rowtype; staff uuid; person record; office jsonb; source jsonb;
 t timestamptz; d date;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
  or current_setting('transaction_isolation')<>'read committed' or p_time is null then return null;end if;
 select * into strict g from private.attendance_v2_punch_permits
  where (organization_id,actor_id,mode_version,grant_version)=(p_org,auth.uid(),p_mode,p_grant)
   and revoked_at is null and valid_from<=p_time and expires_at>p_time
   and valid_from<=clock_timestamp() and expires_at>clock_timestamp() for share;
 perform 1 from private.attendance_v2_identity_employers where employer_id=g.employer_id for share;
 if not found or private.attendance_v2_privilege_lock_session() is not true then return null;end if;
 perform 1 from public.profiles where id=auth.uid() and last_organization_id=p_org and deleted_at is null for share;
 if not found then return null;end if;
 perform 1 from private.attendance_v2_self_read_grants a
 join public.organization_members m on m.id=a.membership_id
 join public.staffs s on s.id=a.staff_id join auth.users u on u.id=a.actor_id
 join public.organizations o on o.id=a.organization_id
 where a.actor_id=auth.uid() and a.organization_id=p_org and a.grant_version=p_grant for share of a,m,s,u,o;
 if not found then return null;end if;
 t:=clock_timestamp(); d:=(p_time at time zone 'Asia/Tokyo')::date;
 staff:=private.attendance_v2_actual_source_self_pin(p_org,p_mode,p_grant,t);
 if staff is null then return null;end if;
 select * into strict person from private.attendance_v2_actual_source_person_day(p_org,staff,auth.uid(),d,t);
 if (person.employer_id,person.worker_id,(person.version_pins->>'assignment')::bigint)
  is distinct from (g.employer_id,g.worker_id,g.assignment_version) then return null;end if;
 office:=private.attendance_v2_office_source_scope(p_org,g.employer_id,d,d+1);
 if (office->>'officeId',(office->>'bindingVersion')::bigint) is distinct from (g.office_id::text,g.binding_version) then return null;end if;
 source:=private.resolve_attendance_v2_office_source_selection(p_org,g.employer_id,g.office_id,d,d+1,p_mode);
 if (source->>'status',source->>'sourceSelection',(source->>'selectionRevision')::bigint,(source->>'headVersion')::bigint)
  is distinct from ('configured','clock',g.selection_revision,g.selection_head) or g.expires_at<=clock_timestamp() then return null;end if;
 return g;
exception when no_data_found or too_many_rows or data_exception then return null;
end$$;
revoke all on function private.attendance_v2_check_punch_permit(uuid,bigint,bigint,timestamptz)
 from public,anon,authenticated,service_role,mcp_import;

create function public.read_attendance_v2_punch_permit(p_org uuid,p_mode bigint,p_grant bigint)
returns uuid language sql volatile security definer set search_path='' as $$
 select (private.attendance_v2_check_punch_permit(p_org,p_mode,p_grant,clock_timestamp())).decision_id
$$;
create function public.sync_attendance_v2_punch(p_org uuid,p_mode bigint,p_grant bigint,p_decision uuid,
 p_event uuid,p_kind text,p_occurred_ms bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare g private.attendance_v2_punch_permits%rowtype; receipt jsonb; occurred timestamptz;
begin
 if p_event is null or p_decision is null or p_occurred_ms is null or p_occurred_ms not between 0 and 253402300799999 then return null;end if;
 occurred:=to_timestamp(p_occurred_ms/1000.0);
 g:=private.attendance_v2_check_punch_permit(p_org,p_mode,p_grant,occurred);
 if g.decision_id is distinct from p_decision then return null;end if;
 receipt:=private.attendance_v2_store_punch(p_org,g.employer_id,g.office_id,g.worker_id,auth.uid(),
   g.assignment_version,p_mode,p_event,p_kind,p_occurred_ms);
 if private.attendance_v2_check_punch_permit(p_org,p_mode,p_grant,occurred) is distinct from g then
  raise exception using errcode='40001',message='selection changed';end if;
 return receipt;
end$$;
revoke all on function public.read_attendance_v2_punch_permit(uuid,bigint,bigint),
 public.sync_attendance_v2_punch(uuid,bigint,bigint,uuid,uuid,text,bigint) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_punch_permit(uuid,bigint,bigint),
 public.sync_attendance_v2_punch(uuid,bigint,bigint,uuid,uuid,text,bigint) to authenticated;
