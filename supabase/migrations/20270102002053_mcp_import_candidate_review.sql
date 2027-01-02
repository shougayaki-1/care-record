-- #853: Narrow read-only candidate review, no candidate or report writing.
-- The candidate has no trusted client binding. Do not infer assigned access.
create function public.review_mcp_import_candidates(
  p_organization_id uuid, p_candidate_id uuid default null,
  p_limit integer default 20, p_offset integer default 0
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
  v_manager boolean;
  v_result jsonb;
begin
  perform private.assert_mcp_record_read(p_organization_id);
  -- The submission control and the independent record-read control must both
  -- remain enabled. Existing candidates lack an authenticated target.
  if not exists (select 1 from private.mcp_import_controls
        where organization_id = p_organization_id and enabled)
     or private.get_member_record_view_scope(p_organization_id, v_actor) is distinct from 'all'
     or private.get_member_record_action_scope(p_organization_id, v_actor, 'create') is distinct from 'all' then
    raise exception 'mcp_import_review_unavailable' using errcode = '42501';
  end if;
  v_manager := coalesce(private.has_management_permission(p_organization_id, v_actor, 'reports')
    and private.get_member_record_action_scope(p_organization_id, v_actor, 'approve') = 'all', false);
  if p_limit is null or p_limit not between 1 and 50 or p_offset is null or p_offset not between 0 and 10000
     or (p_candidate_id is not null and p_offset <> 0) then
    raise exception 'invalid_candidate_query' using errcode = '22023';
  end if;

  if p_candidate_id is not null then
    -- Only explicit detail returns the candidate content. No ORG-wide body.
    select jsonb_build_object('status','pending_review','candidate_id',c.id,
      'created_at',c.created_at,'source_file_name',c.source_file_name,'payload',c.payload,
      'review_available',v_manager)
    into v_result from public.ai_import_candidates c
    where c.organization_id=p_organization_id and c.id=p_candidate_id
      and (c.created_by=v_actor or v_manager);
    if v_result is not null then return v_result; end if;
    -- Processing is evidenced by existing provenance + visible, live report,
    -- not by disappearance from the queue (which can mean discard).
    select jsonb_build_object('status','record_created','candidate_id',p.candidate_id,
      'report_id',r.id,'report_status',r.status,'reviewed_at',p.reviewed_at)
    into v_result from public.ai_import_provenance p
    join public.reports r on r.id=p.report_id
    join public.clients cl on cl.id=r.client_id
    where p.organization_id=p_organization_id and p.candidate_id=p_candidate_id
      and (p.submitted_by=v_actor or v_manager)
      and cl.organization_id=p_organization_id and r.deleted_at is null and private.can_access_report(r.id);
    return coalesce(v_result, jsonb_build_object('status','unavailable','candidate_id',p_candidate_id));
  end if;

  select jsonb_build_object('status','pending_list','items',
    coalesce(jsonb_agg(jsonb_build_object('candidate_id',q.id,'created_at',q.created_at,
      'source_file_name',q.source_file_name,'status','pending_review','review_available',v_manager) order by q.created_at desc,q.id),'[]'::jsonb),
    'has_more',count(*)>p_limit,'limit',p_limit,'offset',p_offset)
  into v_result from (
    select c.id,c.created_at,c.source_file_name from public.ai_import_candidates c
    where c.organization_id=p_organization_id and (c.created_by=v_actor or v_manager)
    order by c.created_at desc,c.id limit p_limit+1 offset p_offset
  ) q;
  if (v_result->>'has_more')::boolean then
    v_result := jsonb_set(v_result,'{items}',(v_result->'items')-p_limit);
  end if;
  return v_result;
end;
$$;
revoke all on function public.review_mcp_import_candidates(uuid,uuid,integer,integer)
  from public, anon, authenticated, service_role, mcp_import;
grant execute on function public.review_mcp_import_candidates(uuid,uuid,integer,integer) to mcp_import;
