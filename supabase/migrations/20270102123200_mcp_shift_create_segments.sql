-- #860: use the existing shift-create proposal, confirmation, and
-- create_shift_with_segments_atomic; no separate decision machinery.
alter table private.mcp_shift_create_proposals
 add column segments jsonb,
 add column segment_references jsonb,
 add constraint mcp_shift_create_segments_shape check (
   (segments is null and segment_references is null) or
   (segments is not null and segment_references is not null and jsonb_typeof(segments)='array' and jsonb_typeof(segment_references)='array'));

create function private.mcp_shift_create_segment_references(p_organization_id uuid,p_start timestamptz,p_end timestamptz,p_segments jsonb)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare v_segment jsonb;v_staff jsonb;v_start timestamptz;v_end timestamptz;
 v_staff_id uuid;v_role_id uuid;v_service_id uuid;v_seen uuid[];
begin
  if p_start is null or p_end is null or p_end<=p_start or p_end-p_start>interval '24 hours'
    or jsonb_typeof(p_segments) is distinct from 'array' then
    raise exception 'invalid_shift_proposal' using errcode='22023';
  end if;
  if jsonb_array_length(p_segments) not between 1 and 32 then
    raise exception 'invalid_shift_proposal' using errcode='22023';
  end if;
  for v_segment in select value from jsonb_array_elements(p_segments) loop
    if jsonb_typeof(v_segment) is distinct from 'object'
      or exists(select 1 from jsonb_object_keys(v_segment) k where k not in ('start_at','end_at','service_type_id','staffs'))
      or jsonb_typeof(v_segment->'start_at') is distinct from 'string'
      or jsonb_typeof(v_segment->'end_at') is distinct from 'string'
      or (v_segment->>'start_at') !~ '[Tt].*([Zz]|[+-][0-9]{2}:[0-9]{2})$'
      or (v_segment->>'end_at') !~ '[Tt].*([Zz]|[+-][0-9]{2}:[0-9]{2})$'
      or jsonb_typeof(v_segment->'staffs') is distinct from 'array'
      or (v_segment ? 'service_type_id' and jsonb_typeof(v_segment->'service_type_id') not in ('string','null')) then
      raise exception 'invalid_shift_proposal' using errcode='22023';
    end if;
    begin
      v_start := (v_segment->>'start_at')::timestamptz;
      v_end := (v_segment->>'end_at')::timestamptz;
      v_service_id := nullif(v_segment->>'service_type_id','')::uuid;
    exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
      raise exception 'invalid_shift_proposal' using errcode='22023';
    end;
    if v_start is null or v_end is null or v_start<p_start or v_end>p_end or v_end<=v_start
      or jsonb_array_length(v_segment->'staffs') not between 1 and 20
      or (v_service_id is not null and not exists(select 1 from public.service_types where id=v_service_id and organization_id=p_organization_id and deleted_at is null and is_active is true)) then
      raise exception 'invalid_shift_proposal' using errcode='22023';
    end if;
    v_seen := array[]::uuid[];
    for v_staff in select value from jsonb_array_elements(v_segment->'staffs') loop
      if jsonb_typeof(v_staff) is distinct from 'object'
        or exists(select 1 from jsonb_object_keys(v_staff) k where k not in ('staff_id','staff_role_id'))
        or jsonb_typeof(v_staff->'staff_id') is distinct from 'string'
        or (v_staff ? 'staff_role_id' and jsonb_typeof(v_staff->'staff_role_id') not in ('string','null')) then
        raise exception 'invalid_shift_proposal' using errcode='22023';
      end if;
      begin
        v_staff_id := (v_staff->>'staff_id')::uuid;
        v_role_id := nullif(v_staff->>'staff_role_id','')::uuid;
      exception when invalid_text_representation then
        raise exception 'invalid_shift_proposal' using errcode='22023';
      end;
      if v_staff_id is null or v_staff_id=any(v_seen)
        or not exists(select 1 from public.staffs where id=v_staff_id and organization_id=p_organization_id and deleted_at is null and archived_at is null)
        or (v_role_id is not null and not exists(select 1 from public.staff_roles where id=v_role_id and organization_id=p_organization_id and deleted_at is null and is_active is true)) then
        raise exception 'invalid_shift_proposal' using errcode='22023';
      end if;
      v_seen := array_append(v_seen,v_staff_id);
    end loop;
  end loop;
  -- No staff can be scheduled twice over the same proposed interval.
  if exists(
    with assigned as (select ord,(s.value->>'start_at')::timestamptz as st,(s.value->>'end_at')::timestamptz as en,(a.value->>'staff_id')::uuid as staff
      from jsonb_array_elements(p_segments) with ordinality s(value,ord) cross join lateral jsonb_array_elements(s.value->'staffs') a(value))
    select from assigned a join assigned b on a.ord<b.ord and a.staff=b.staff and a.st<b.en and a.en>b.st
  ) then raise exception 'invalid_shift_proposal' using errcode='22023';end if;
  return (select jsonb_agg(jsonb_build_object(
    'start_at',s.value->>'start_at','end_at',s.value->>'end_at','service_type_id',nullif(s.value->>'service_type_id',''),'service_name',t.name,'service_active',t.is_active,
    'staffs',(select jsonb_agg(jsonb_build_object('staff_id',st.id,'staff_name',st.name,
      'staff_role_id',nullif(a.value->>'staff_role_id',''),'role_name',r.name,'role_active',r.is_active) order by a.ord)
      from jsonb_array_elements(s.value->'staffs') with ordinality a(value,ord)
      join public.staffs st on st.id=(a.value->>'staff_id')::uuid and st.organization_id=p_organization_id
      left join public.staff_roles r on r.id=nullif(a.value->>'staff_role_id','')::uuid and r.organization_id=p_organization_id)
    ) order by s.ord) from jsonb_array_elements(p_segments) with ordinality s(value,ord)
    left join public.service_types t on t.id=nullif(s.value->>'service_type_id','')::uuid and t.organization_id=p_organization_id);
end$$;
revoke all on function private.mcp_shift_create_segment_references(uuid,timestamptz,timestamptz,jsonb) from public,anon,authenticated,service_role,mcp_import;

create function public.propose_mcp_shift_create_segments(p_organization_id uuid,p_client_id uuid,p_start timestamptz,p_end timestamptz,p_segments jsonb)
returns jsonb language plpgsql volatile security definer set search_path='' set lock_timeout='5s' as $$
declare refs jsonb;existing jsonb; anchor_staff uuid;
begin
 perform private.assert_mcp_shift_read(p_organization_id);
 perform 1 from public.organizations where id=p_organization_id and deleted_at is null for share;
 if not found then raise insufficient_privilege;end if;
 perform 1 from public.organization_members where organization_id=p_organization_id and user_id=auth.uid() for share;
 if not found then raise insufficient_privilege;end if;
 lock table public.organization_member_roles,public.organization_roles,public.assignments in share mode;
 lock table public.staffs,public.staff_roles,public.service_types,public.clients in share mode;
 -- Check before looking up referenced identities. The original create
 -- proposal rechecks these same feature switches and actor permissions.
 perform private.assert_mcp_shift_read(p_organization_id);
 if private.get_member_shift_action_scope(p_organization_id,auth.uid(),'view') is distinct from 'all'
   or private.get_member_shift_action_scope(p_organization_id,auth.uid(),'create') is distinct from 'all'
   or not exists(select from private.mcp_shift_create_controls where organization_id=p_organization_id and enabled)
   or not exists(select from private.mcp_person_search_controls where organization_id=p_organization_id and enabled)
   or not private.can_access_client(p_client_id) then raise insufficient_privilege;end if;
 refs:=private.mcp_shift_create_segment_references(p_organization_id,p_start,p_end,p_segments);
 anchor_staff:=(p_segments->0->'staffs'->0->>'staff_id')::uuid;
 existing:=public.propose_mcp_shift_create(p_organization_id,p_client_id,anchor_staff,p_start,p_end);
 update private.mcp_shift_create_proposals set segments=p_segments,segment_references=refs
   where id=(existing->>'proposal_id')::uuid and actor_id=auth.uid();
 if not found or not private.is_mcp_oauth_active() then raise insufficient_privilege;end if;
 return existing||jsonb_build_object('segment_count',jsonb_array_length(p_segments));
end$$;
revoke all on function public.propose_mcp_shift_create_segments(uuid,uuid,timestamptz,timestamptz,jsonb) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.propose_mcp_shift_create_segments(uuid,uuid,timestamptz,timestamptz,jsonb) to mcp_import;

create or replace function public.confirm_mcp_shift_create(p_proposal_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare p private.mcp_shift_create_proposals%rowtype; v_shift uuid; v_client text; v_staff text; result jsonb;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or not private.is_session_active() then raise exception 'permission_denied' using errcode='42501'; end if;
  perform pg_catalog.set_config('lock_timeout','5s',true);
  select * into p from private.mcp_shift_create_proposals where id=p_proposal_id and actor_id=auth.uid() for update;
  if not found then raise exception 'proposal_unavailable' using errcode='42501'; end if;
  if not private.mcp_shift_create_oauth_valid(p.actor_id,p.oauth_client_id,p.oauth_session_id) then raise exception 'proposal_unavailable' using errcode='42501'; end if;
  perform 1 from public.organizations where id=p.organization_id and deleted_at is null and name=p.organization_name for share;
  if not found then raise exception 'proposal_unavailable' using errcode='42501'; end if;
  perform 1 from public.organization_members where organization_id=p.organization_id and user_id=auth.uid() for share;
  if not found then raise exception 'proposal_unavailable' using errcode='42501'; end if;
  lock table public.organization_member_roles,public.organization_roles,public.assignments in share mode;
  perform 1 from public.user_session_activity where user_id=auth.uid() and auth_session_id=auth.jwt()->>'session_id' and revoked_at is null and last_activity>=clock_timestamp()-interval '24 hours' and absolute_expires_at>clock_timestamp() for share;
  if not found or not private.is_org_member(p.organization_id) or not private.is_session_active()
    or private.get_member_shift_action_scope(p.organization_id,auth.uid(),'view') is distinct from 'all'
    or private.get_member_shift_action_scope(p.organization_id,auth.uid(),'create') is distinct from 'all'
    or not private.can_access_client(p.client_id)
    or not exists(select 1 from private.mcp_shift_create_controls where organization_id=p.organization_id and enabled)
    or not exists(select 1 from private.mcp_shift_read_controls where organization_id=p.organization_id and enabled)
    or not exists(select 1 from private.mcp_person_search_controls where organization_id=p.organization_id and enabled) then raise exception 'proposal_unavailable' using errcode='42501'; end if;
  if p.shift_id is not null then
    select jsonb_build_object('status','created','shift_id',id,'organization_id',organization_id,'google_sync_status',google_sync_status,'newly_created',false) into result from public.shifts where id=p.shift_id and organization_id=p.organization_id;
    return result;
  end if;
  if p.expires_at<=clock_timestamp() then raise exception 'proposal_expired' using errcode='22023'; end if;
  if p.segments is not null then
    lock table public.staffs,public.staff_roles,public.service_types,public.clients in share mode;
    begin
      if private.mcp_shift_create_segment_references(p.organization_id,p.start_at,p.end_at,p.segments) is distinct from p.segment_references
      then raise exception 'proposal_changed' using errcode='22023';end if;
    exception when invalid_parameter_value then raise exception 'proposal_changed' using errcode='22023';end;
  end if;
  select name into v_client from public.clients where id=p.client_id and organization_id=p.organization_id and deleted_at is null and private.can_access_client(id) for share;
  select name into v_staff from public.staffs where id=p.staff_id and organization_id=p.organization_id and deleted_at is null and archived_at is null for share;
  if v_client is distinct from p.client_name or v_staff is distinct from p.staff_name then raise exception 'proposal_changed' using errcode='22023'; end if;
  -- Serialize the check with every existing write path, including ordinary app writes.
  lock table public.shifts,public.shift_segments,public.shift_segment_staffs,public.shift_staffs in share row exclusive mode;
  if p.expires_at<=clock_timestamp() or not exists(select 1 from public.user_session_activity where user_id=auth.uid() and auth_session_id=auth.jwt()->>'session_id' and revoked_at is null and last_activity>=clock_timestamp()-interval '24 hours' and absolute_expires_at>clock_timestamp()) or not private.mcp_shift_create_oauth_valid(p.actor_id,p.oauth_client_id,p.oauth_session_id) then raise exception 'proposal_expired' using errcode='22023'; end if;
  if p.segments is null and exists(select 1 from public.shifts s where s.organization_id=p.organization_id and s.deleted_at is null and s.status is distinct from 'cancelled'
    and ((s.client_id=p.client_id and s.start_at<p.end_at and s.end_at>p.start_at)
      or (s.start_at<p.end_at and s.end_at>p.start_at and exists(select 1 from public.shift_staffs x where x.shift_id=s.id and x.staff_id=p.staff_id) and not exists(select 1 from public.shift_segments x join public.shift_segment_staffs y on y.segment_id=x.id where x.shift_id=s.id and y.staff_id=p.staff_id))
      or exists(select 1 from public.shift_segments x join public.shift_segment_staffs y on y.segment_id=x.id where x.shift_id=s.id and y.staff_id=p.staff_id and x.start_at<p.end_at and x.end_at>p.start_at))) then
    raise exception 'shift_conflict' using errcode='23505';
  end if;
  if p.segments is not null then
    if exists(select from public.shifts x where x.organization_id=p.organization_id and x.deleted_at is null
       and x.status is distinct from 'cancelled' and x.client_id=p.client_id and x.start_at<p.end_at and x.end_at>p.start_at)
       or exists(
        with assigned as (select (a.value->>'staff_id')::uuid sid,(s.value->>'start_at')::timestamptz st,(s.value->>'end_at')::timestamptz en
          from jsonb_array_elements(p.segments) s(value) cross join lateral jsonb_array_elements(s.value->'staffs') a(value))
        select from assigned a join public.shifts x on x.organization_id=p.organization_id
         where x.deleted_at is null and x.status is distinct from 'cancelled'
           and ((x.start_at<a.en and x.end_at>a.st
             and exists(select from public.shift_staffs st where st.shift_id=x.id and st.staff_id=a.sid)
             and not exists(select from public.shift_segments t join public.shift_segment_staffs ts on ts.segment_id=t.id
               where t.shift_id=x.id and ts.staff_id=a.sid))
             or exists(select from public.shift_segments t join public.shift_segment_staffs ts on ts.segment_id=t.id
               where t.shift_id=x.id and ts.staff_id=a.sid and t.start_at<a.en and t.end_at>a.st))
       ) then raise exception 'shift_conflict' using errcode='23505';end if;
    if p.expires_at<=clock_timestamp() or not private.is_session_active()
      or not private.mcp_shift_create_oauth_valid(p.actor_id,p.oauth_client_id,p.oauth_session_id)
      then raise exception 'proposal_expired' using errcode='22023';end if;
    v_shift := public.create_shift_with_segments_atomic(p.organization_id,jsonb_build_object('client_id',p.client_id,
      'title',v_client||' ('||btrim(v_staff)||' 他区間)','start_at',p.start_at,'end_at',p.end_at,'status','published','segments',p.segments));
  else
  v_shift := public.create_shift_with_segments_atomic(p.organization_id,jsonb_build_object('client_id',p.client_id,'title',v_client||' ('||btrim(v_staff)||')','start_at',p.start_at,'end_at',p.end_at,'status','published','segments',jsonb_build_array(jsonb_build_object('start_at',p.start_at,'end_at',p.end_at,'staffs',jsonb_build_array(jsonb_build_object('staff_id',p.staff_id))))));
  end if;
  insert into public.audit_events(organization_id,actor_id,session_id,action_type,resource_type,resource_id,outcome,details)
    values(p.organization_id,auth.uid(),auth.jwt()->>'session_id','shift.create','shift',v_shift::text,'success',jsonb_build_object('source','mcp_confirmation','proposal_id',p.id));
  update private.mcp_shift_create_proposals set shift_id=v_shift,confirmed_at=clock_timestamp(),confirmed_session_id=auth.jwt()->>'session_id' where id=p.id;
  return jsonb_build_object('status','created','shift_id',v_shift,'organization_id',p.organization_id,'google_sync_status','pending_upsert','newly_created',true);
end $$;

create or replace function public.get_mcp_shift_create_proposal(p_proposal_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare p private.mcp_shift_create_proposals%rowtype; result jsonb;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or not private.is_session_active() then raise exception 'permission_denied' using errcode='42501'; end if;
  select * into p from private.mcp_shift_create_proposals where id=p_proposal_id and actor_id=auth.uid();
  if not found or not private.is_org_member(p.organization_id)
    or private.get_member_shift_action_scope(p.organization_id,auth.uid(),'view') is distinct from 'all'
    or private.get_member_shift_action_scope(p.organization_id,auth.uid(),'create') is distinct from 'all'
    or not private.can_access_client(p.client_id)
    or not exists(select 1 from private.mcp_shift_create_controls where organization_id=p.organization_id and enabled)
    or not exists(select 1 from private.mcp_shift_read_controls where organization_id=p.organization_id and enabled)
    or not exists(select 1 from private.mcp_person_search_controls where organization_id=p.organization_id and enabled)
    or not private.mcp_shift_create_oauth_valid(p.actor_id,p.oauth_client_id,p.oauth_session_id) then return null; end if;
  select jsonb_build_object('proposal_id',p.id,'organization_name',p.organization_name,'client_name',p.client_name,'staff_name',p.staff_name,'start_at',p.start_at,'end_at',p.end_at,'expires_at',p.expires_at,'status',case when p.shift_id is not null then 'created' when p.expires_at<=clock_timestamp() then 'expired' else 'confirmation_required' end,'shift_id',p.shift_id)
    into result from public.organizations o join public.clients c on c.id=p.client_id and c.organization_id=o.id and c.deleted_at is null
    join public.staffs s on s.id=p.staff_id and s.organization_id=o.id and s.deleted_at is null and s.archived_at is null
    where o.id=p.organization_id and o.deleted_at is null;
  if result is not null and p.segments is not null then
    if p.shift_id is null then
      begin
        if private.mcp_shift_create_segment_references(p.organization_id,p.start_at,p.end_at,p.segments) is distinct from p.segment_references then return null;end if;
      exception when invalid_parameter_value then return null;end;
    end if;
    -- Review shows the names frozen when the proposal was made. The
    -- confirmation rechecks all current references, not display strings.
    result:=result||jsonb_build_object('segment_references',p.segment_references);
  end if;
  return result;
end $$;

revoke all on function public.get_mcp_shift_create_proposal(uuid),public.confirm_mcp_shift_create(uuid) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.get_mcp_shift_create_proposal(uuid),public.confirm_mcp_shift_create(uuid) to authenticated;
notify pgrst,'reload schema';
