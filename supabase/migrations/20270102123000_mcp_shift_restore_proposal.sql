-- #860: restore a cancelled (not logically deleted) shift via the
-- existing immutable cancel proposal and authenticated Web confirmation.
alter table private.mcp_shift_cancel_proposals drop constraint mcp_shift_cancel_proposals_operation_check,
 add constraint mcp_shift_cancel_proposals_operation_check check(operation in ('cancel','soft_delete','restore'));

create or replace function private.prepare_mcp_shift_cancel(p_org uuid,p_shift uuid,p_operation text,p_reason text)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare s public.shifts%rowtype; v_refs jsonb; v_before jsonb; v_snapshot bytea; v_id uuid; v_action text;
begin
  perform pg_catalog.set_config('lock_timeout','5s',true);
  perform private.assert_mcp_shift_read(p_org);
  if p_operation is null or p_operation not in ('cancel','soft_delete','restore') or p_reason is null or char_length(p_reason)>500 then
    raise exception 'invalid_shift_proposal' using errcode='22023';
  end if;
  v_action := case when p_operation in ('cancel','restore') then 'edit' else 'delete' end;
  perform 1 from public.organizations where id=p_org and deleted_at is null for share;
  if not found then raise exception 'proposal_unavailable' using errcode='42501'; end if;
  perform 1 from public.organization_members where organization_id=p_org and user_id=auth.uid() for share;
  if not found then raise exception 'proposal_unavailable' using errcode='42501'; end if;
  lock table public.organization_member_roles,public.organization_roles,public.assignments in share mode;
  lock table public.staffs,public.clients in share mode;
  lock table public.shifts,public.shift_segments,public.shift_segment_staffs,public.shift_staffs,public.reports,public.report_shifts in share mode;
  perform private.assert_mcp_shift_read(p_org);
  if private.get_member_shift_action_scope(p_org,auth.uid(),'view') is distinct from 'all'
    or private.get_member_shift_action_scope(p_org,auth.uid(),v_action) is distinct from 'all'
    or not exists(select 1 from private.mcp_shift_cancel_controls where organization_id=p_org and enabled)
    or not exists(select 1 from private.mcp_person_search_controls where organization_id=p_org and enabled) then
    raise exception 'proposal_unavailable' using errcode='42501';
  end if;
  select * into s from public.shifts where id=p_shift and organization_id=p_org and deleted_at is null;
  if not found or (p_operation='cancel' and s.status='cancelled') or (p_operation='restore' and s.status is distinct from 'cancelled') or not private.can_access_shift(s.id)
    or not private.can_access_client(s.client_id) then raise exception 'proposal_unavailable' using errcode='42501'; end if;
  v_refs := private.mcp_shift_cancel_references(p_org,p_shift);
  if v_refs is null or nullif(v_refs->'organization'->>'name','') is null or v_refs->'organization'->>'deleted_at' is not null
    or nullif(v_refs->'client'->>'name','') is null or v_refs->'client'->>'deleted_at' is not null
    or exists(select 1 from jsonb_array_elements(v_refs->'staffs') x where nullif(x->>'name','') is null or x->>'deleted_at' is not null) then
    raise exception 'proposal_unavailable' using errcode='42501';
  end if;
  if p_operation='restore' and (v_refs->'client'->>'archived_at' is not null
    or exists(select from jsonb_array_elements(v_refs->'staffs') x where x->>'archived_at' is not null)) then
    raise exception 'proposal_unavailable' using errcode='42501'; end if;
  v_snapshot := private.mcp_shift_cancel_snapshot(p_org,p_shift);
  v_before := jsonb_build_object('id',s.id,'title',s.title,'start_at',s.start_at,'end_at',s.end_at,'status',s.status,
    'linked_report_count',(select count(distinct r.id) from public.reports r where r.deleted_at is null and
      (r.shift_id=s.id or exists(select 1 from public.report_shifts rs where rs.report_id=r.id and rs.shift_id=s.id)
      or exists(select 1 from public.shift_segments seg where seg.id=r.segment_id and seg.shift_id=s.id))));
  if v_snapshot is null or not private.is_mcp_oauth_active() then raise exception 'proposal_unavailable' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('mcp_shift_cancel:'||auth.uid()::text,0));
  if (select count(*) from private.mcp_shift_cancel_proposals where actor_id=auth.uid() and created_at>clock_timestamp()-interval '1 hour')>=50 then
    raise exception 'proposal_limit' using errcode='54000';
  end if;
  if not private.is_mcp_oauth_active() then raise exception 'proposal_unavailable' using errcode='42501'; end if;
  insert into private.mcp_shift_cancel_proposals(organization_id,actor_id,oauth_client_id,oauth_session_id,shift_id,original_snapshot,before_content,operation,reason,reference_content)
    values(p_org,auth.uid(),(auth.jwt()->>'client_id')::uuid,(auth.jwt()->>'session_id')::uuid,p_shift,v_snapshot,v_before,p_operation,p_reason,v_refs)
    returning id into v_id;
  return v_id;
end $$;
create or replace function private.confirm_mcp_shift_cancel(p_proposal_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  p private.mcp_shift_cancel_proposals%rowtype; s public.shifts%rowtype;
  v_action text; v_years smallint; v_basis text; v_now timestamptz; v_deadline timestamptz; v_count integer;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or not private.is_session_active() then
    raise exception 'proposal_unavailable' using errcode='42501';
  end if;
  perform pg_catalog.set_config('lock_timeout','5s',true);
  select * into p from private.mcp_shift_cancel_proposals where id=p_proposal_id and actor_id=auth.uid() for update;
  if not found or not private.mcp_shift_cancel_oauth_valid(p.actor_id,p.oauth_client_id,p.oauth_session_id) then
    raise exception 'proposal_unavailable' using errcode='42501';
  end if;
  v_action := case when p.operation in ('cancel','restore') then 'edit' else 'delete' end;
  perform 1 from public.organizations where id=p.organization_id and deleted_at is null for share;
  if not found then raise exception 'proposal_unavailable' using errcode='42501'; end if;
  perform 1 from public.organization_members where organization_id=p.organization_id and user_id=auth.uid() for share;
  if not found then raise exception 'proposal_unavailable' using errcode='42501'; end if;
  lock table public.organization_member_roles,public.organization_roles,public.assignments in share mode;
  perform 1 from public.user_session_activity where user_id=auth.uid() and auth_session_id=auth.jwt()->>'session_id'
    and revoked_at is null and last_activity>=clock_timestamp()-interval '24 hours' and absolute_expires_at>clock_timestamp() for share;
  if not found or not private.is_session_active() or not private.is_org_member(p.organization_id)
    or private.get_member_shift_action_scope(p.organization_id,auth.uid(),'view') is distinct from 'all'
    or private.get_member_shift_action_scope(p.organization_id,auth.uid(),v_action) is distinct from 'all'
    or not exists(select 1 from private.mcp_shift_cancel_controls where organization_id=p.organization_id and enabled)
    or not exists(select 1 from private.mcp_shift_read_controls where organization_id=p.organization_id and enabled)
    or not exists(select 1 from private.mcp_person_search_controls where organization_id=p.organization_id and enabled) then
    raise exception 'proposal_unavailable' using errcode='42501';
  end if;
  lock table public.staffs,public.clients in share mode;
  lock table public.shifts,public.shift_segments,public.shift_segment_staffs,public.shift_staffs in share row exclusive mode;
  lock table public.reports,public.report_shifts in share mode;
  select * into s from public.shifts where id=p.shift_id and organization_id=p.organization_id;
  if not found or not private.can_access_client(s.client_id)
    or not private.is_session_active() or not private.mcp_shift_cancel_oauth_valid(p.actor_id,p.oauth_client_id,p.oauth_session_id) then
    raise exception 'proposal_unavailable' using errcode='42501';
  end if;
  if p.confirmed_at is not null then
    return jsonb_build_object('status','updated','operation',p.operation,'shift_id',p.shift_id,
      'organization_id',p.organization_id,'newly_updated',false);
  end if;
  if s.deleted_at is not null or not private.can_access_shift(s.id) then raise exception 'proposal_unavailable' using errcode='42501'; end if;
  if p.expires_at<=clock_timestamp() then raise exception 'proposal_expired' using errcode='22023'; end if;
  if private.mcp_shift_cancel_snapshot(p.organization_id,p.shift_id) is distinct from p.original_snapshot
    or private.mcp_shift_cancel_references(p.organization_id,p.shift_id) is distinct from p.reference_content then
    raise exception 'proposal_changed' using errcode='22023';
  end if;
  if p.operation='cancel' then
    update public.shifts set status='cancelled',cancel_reason=p.reason,updated_at=clock_timestamp(),is_modified=true,
      google_sync_status='pending_upsert',google_sync_error=null,google_synced_at=null where id=s.id;
    insert into public.audit_events(organization_id,actor_id,session_id,action_type,resource_type,resource_id,outcome,reason,details)
      values(p.organization_id,auth.uid(),auth.jwt()->>'session_id','shift.cancel','shift',s.id::text,'success',p.reason,
        jsonb_build_object('source','mcp_confirmation','proposal_id',p.id));
  elsif p.operation='restore' then
    if s.status is distinct from 'cancelled'
      or exists(select from public.clients c where c.id=s.client_id and (c.deleted_at is not null or c.archived_at is not null))
      or exists(select from jsonb_array_elements(p.reference_content->'staffs') a where a->>'archived_at' is not null)
      then raise exception 'proposal_changed' using errcode='22023'; end if;
    -- Same overlap semantics as the existing confirmed update: client over
    -- the full period, each assigned staff over explicit segment or legacy
    -- parent period. Never reopen a conflicting cancelled shift silently.
    if exists(select from public.shifts x where x.organization_id=s.organization_id and x.id<>s.id
      and x.deleted_at is null and x.status is distinct from 'cancelled' and x.client_id=s.client_id
      and x.start_at<s.end_at and x.end_at>s.start_at) or exists(
      with assigned as (
        select a.staff_id,t.start_at,t.end_at from public.shift_segments t
          join public.shift_segment_staffs a on a.segment_id=t.id where t.shift_id=s.id
        union all
        select a.staff_id,s.start_at,s.end_at from public.shift_staffs a where a.shift_id=s.id
          and not exists(select from public.shift_segments t join public.shift_segment_staffs ts on ts.segment_id=t.id
            where t.shift_id=s.id and ts.staff_id=a.staff_id)
      )
      select from assigned a join public.shifts x on x.organization_id=s.organization_id and x.id<>s.id
      where x.deleted_at is null and x.status is distinct from 'cancelled'
      and ((x.start_at<a.end_at and x.end_at>a.start_at
        and exists(select from public.shift_staffs st where st.shift_id=x.id and st.staff_id=a.staff_id)
        and not exists(select from public.shift_segments t join public.shift_segment_staffs ts on ts.segment_id=t.id
          where t.shift_id=x.id and ts.staff_id=a.staff_id))
        or exists(select from public.shift_segments t join public.shift_segment_staffs ts on ts.segment_id=t.id
          where t.shift_id=x.id and ts.staff_id=a.staff_id and t.start_at<a.end_at and t.end_at>a.start_at))
    ) then raise exception 'shift_conflict' using errcode='23505';end if;
    if not private.is_session_active() or p.expires_at<=clock_timestamp()
      or not private.mcp_shift_cancel_oauth_valid(p.actor_id,p.oauth_client_id,p.oauth_session_id)
      then raise exception 'proposal_expired' using errcode='22023';end if;
    update public.shifts set status='published',cancel_reason=null,updated_at=clock_timestamp(),is_modified=true,
      google_sync_status='pending_upsert',google_sync_error=null,google_synced_at=null where id=s.id;
    insert into public.audit_events(organization_id,actor_id,session_id,action_type,resource_type,resource_id,outcome,reason,details)
      values(p.organization_id,auth.uid(),auth.jwt()->>'session_id','shift.reopen','shift',s.id::text,'success',p.reason,
        jsonb_build_object('source','mcp_confirmation','proposal_id',p.id));
  else
    select retention_years,legal_basis into v_years,v_basis from public.retention_policies
      where organization_id=p.organization_id and resource_type='shift' for share;
    if not found then raise exception 'retention_policy_required' using errcode='22023'; end if;
    v_now := clock_timestamp();
    v_deadline := ((v_now at time zone 'UTC') + make_interval(years=>v_years)) at time zone 'UTC';
    -- Match Date.setUTCFullYear on February 29 when the target year is not leap.
    if extract(month from v_now at time zone 'UTC')=2 and extract(day from v_now at time zone 'UTC')=29
      and extract(day from v_deadline at time zone 'UTC')=28 then v_deadline := v_deadline + interval '1 day'; end if;
    v_count := public.soft_delete_shifts_atomic(p.organization_id,array[s.id],p.reason,v_deadline,'pending_delete');
    if v_count<>1 then raise exception 'proposal_changed' using errcode='22023'; end if;
    insert into public.audit_events(organization_id,actor_id,session_id,action_type,resource_type,resource_id,outcome,reason,details)
      values(p.organization_id,auth.uid(),auth.jwt()->>'session_id','shift.bulk_soft_delete','shift',s.id::text,'success',p.reason,
        jsonb_build_object('source','mcp_confirmation','proposal_id',p.id,'shiftIds',jsonb_build_array(s.id),'count',1,'legalBasis',v_basis));
  end if;
  update private.mcp_shift_cancel_proposals set confirmed_at=clock_timestamp(),confirmed_session_id=auth.jwt()->>'session_id' where id=p.id;
  return jsonb_build_object('status','updated','operation',p.operation,'shift_id',s.id,
    'organization_id',p.organization_id,'newly_updated',true);
end $$;
create or replace function public.get_mcp_shift_cancel_proposal(p_proposal_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare p private.mcp_shift_cancel_proposals%rowtype; s public.shifts%rowtype; v_action text;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or not private.is_session_active() then
    raise exception 'proposal_unavailable' using errcode='42501';
  end if;
  select * into p from private.mcp_shift_cancel_proposals where id=p_proposal_id and actor_id=auth.uid();
  if not found then return null; end if;
  v_action := case when p.operation in ('cancel','restore') then 'edit' else 'delete' end;
  if not private.mcp_shift_cancel_oauth_valid(p.actor_id,p.oauth_client_id,p.oauth_session_id)
    or not private.is_org_member(p.organization_id)
    or private.get_member_shift_action_scope(p.organization_id,auth.uid(),'view') is distinct from 'all'
    or private.get_member_shift_action_scope(p.organization_id,auth.uid(),v_action) is distinct from 'all'
    or not exists(select 1 from public.organizations where id=p.organization_id and deleted_at is null)
    or not exists(select 1 from private.mcp_shift_cancel_controls where organization_id=p.organization_id and enabled)
    or not exists(select 1 from private.mcp_shift_read_controls where organization_id=p.organization_id and enabled)
    or not exists(select 1 from private.mcp_person_search_controls where organization_id=p.organization_id and enabled) then return null; end if;
  select * into s from public.shifts where id=p.shift_id and organization_id=p.organization_id;
  if not found or not private.can_access_client(s.client_id) then return null; end if;
  if p.confirmed_at is not null then
    return jsonb_build_object('status','updated','operation',p.operation,'shift_id',s.id,'google_sync_status',s.google_sync_status);
  end if;
  if s.deleted_at is not null or not private.can_access_shift(s.id) then return null; end if;
  if p.expires_at<=clock_timestamp() then return jsonb_build_object('status','expired'); end if;
  if private.mcp_shift_cancel_snapshot(p.organization_id,p.shift_id) is distinct from p.original_snapshot
    or private.mcp_shift_cancel_references(p.organization_id,p.shift_id) is distinct from p.reference_content then
    return jsonb_build_object('status','changed');
  end if;
  return jsonb_build_object('status','confirmation_required','proposal_id',p.id,'expires_at',p.expires_at,
    'operation',p.operation,'reason',p.reason,'before',p.before_content,'references',p.reference_content);
end $$;
create or replace function public.get_mcp_shift_cancel_result(p_organization_id uuid,p_proposal_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare p private.mcp_shift_cancel_proposals%rowtype; s public.shifts%rowtype; v_action text;
begin
  perform private.assert_mcp_shift_read(p_organization_id);
  select * into p from private.mcp_shift_cancel_proposals where id=p_proposal_id and organization_id=p_organization_id
    and actor_id=auth.uid() and oauth_client_id::text=auth.jwt()->>'client_id' and oauth_session_id::text=auth.jwt()->>'session_id';
  if not found then return null; end if;
  v_action := case when p.operation in ('cancel','restore') then 'edit' else 'delete' end;
  if private.get_member_shift_action_scope(p_organization_id,auth.uid(),'view') is distinct from 'all'
    or private.get_member_shift_action_scope(p_organization_id,auth.uid(),v_action) is distinct from 'all'
    or not exists(select 1 from private.mcp_shift_cancel_controls where organization_id=p_organization_id and enabled)
    or not exists(select 1 from private.mcp_person_search_controls where organization_id=p_organization_id and enabled) then
    raise exception 'proposal_unavailable' using errcode='42501';
  end if;
  select * into s from public.shifts where id=p.shift_id and organization_id=p.organization_id;
  if not found or not private.can_access_client(s.client_id) then return null; end if;
  if p.confirmed_at is not null then
    return jsonb_build_object('status','updated','operation',p.operation,'shift_id',s.id,'google_sync_status',s.google_sync_status);
  end if;
  if s.deleted_at is not null or not private.can_access_shift(s.id) then return null; end if;
  if p.expires_at<=clock_timestamp() then return jsonb_build_object('status','expired'); end if;
  if private.mcp_shift_cancel_snapshot(p.organization_id,p.shift_id) is distinct from p.original_snapshot
    or private.mcp_shift_cancel_references(p.organization_id,p.shift_id) is distinct from p.reference_content then
    return jsonb_build_object('status','changed');
  end if;
  return jsonb_build_object('status','confirmation_required');
end $$;

-- Reassert existing privileges. No MCP caller receives the confirmation RPC.
revoke all on function private.prepare_mcp_shift_cancel(uuid,uuid,text,text),private.confirm_mcp_shift_cancel(uuid) from public,anon,authenticated,service_role,mcp_import;
revoke all on function public.get_mcp_shift_cancel_proposal(uuid),public.get_mcp_shift_cancel_result(uuid,uuid) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.get_mcp_shift_cancel_proposal(uuid) to authenticated;
grant execute on function public.get_mcp_shift_cancel_result(uuid,uuid) to mcp_import;
notify pgrst,'reload schema';
