-- #860: preserve the exact per-item outcome of the existing Web confirmation.
-- Legacy batches have no recorded attempt status; do not infer unselected.
alter table private.mcp_shift_update_batch_items
 add column last_attempt_status text check(last_attempt_status in ('not_attempted','updated','shift_conflict','proposal_changed','proposal_expired')),
 add column last_attempt_at timestamptz,
 add constraint mcp_shift_batch_attempt_shape check (
   (last_attempt_status is null and last_attempt_at is null)
   or (last_attempt_status='not_attempted' and last_attempt_at is null)
   or (last_attempt_status in ('updated','shift_conflict','proposal_changed','proposal_expired') and last_attempt_at is not null)
 );
alter table private.mcp_shift_update_batch_items alter column last_attempt_status set default 'not_attempted';

create or replace function public.confirm_mcp_shift_update_batch(p_batch_id uuid,p_proposal_ids uuid[])
returns jsonb language plpgsql volatile security definer set search_path = '' set lock_timeout = '5s' as $$
declare v_batch private.mcp_shift_update_batches%rowtype; v_id uuid; v_result jsonb; v_results jsonb := '[]'::jsonb; v_message text;
begin
  if auth.uid() is null or auth.role() is distinct from 'authenticated' or not private.is_session_active() then
    raise exception 'proposal_unavailable' using errcode='42501';
  end if;
  if p_proposal_ids is null or cardinality(p_proposal_ids) not between 1 and 10
    or array_position(p_proposal_ids,null) is not null
    or (select count(distinct x) from unnest(p_proposal_ids) x) <> cardinality(p_proposal_ids) then
    raise exception 'invalid_shift_proposal' using errcode='22023';
  end if;
  select * into v_batch from private.mcp_shift_update_batches where id=p_batch_id and actor_id=auth.uid() for update;
  if not found or not private.mcp_shift_update_oauth_valid(v_batch.actor_id,v_batch.oauth_client_id,v_batch.oauth_session_id) then
    raise exception 'proposal_unavailable' using errcode='42501';
  end if;
  if exists(select 1 from unnest(p_proposal_ids) x where not exists(
    select 1 from private.mcp_shift_update_batch_items i where i.batch_id=v_batch.id and i.proposal_id=x)) then
    raise exception 'proposal_unavailable' using errcode='42501';
  end if;
  -- Stable order prevents different selections from locking proposals in opposite order.
  for v_id in select i.proposal_id from private.mcp_shift_update_batch_items i
    where i.batch_id=v_batch.id and i.proposal_id=any(p_proposal_ids) order by i.position loop
    begin
      v_result := private.confirm_mcp_shift_update(v_id);
      update private.mcp_shift_update_batch_items set last_attempt_status='updated',last_attempt_at=clock_timestamp() where batch_id=v_batch.id and proposal_id=v_id;
      v_results := v_results || jsonb_build_array(jsonb_build_object('proposal_id',v_id,'status','updated','result',v_result));
    exception when unique_violation or invalid_parameter_value then
      get stacked diagnostics v_message = message_text;
      if v_message not in ('shift_conflict','proposal_changed','proposal_expired') then raise; end if;
      update private.mcp_shift_update_batch_items set last_attempt_status=v_message,last_attempt_at=clock_timestamp() where batch_id=v_batch.id and proposal_id=v_id;
      v_results := v_results || jsonb_build_array(jsonb_build_object('proposal_id',v_id,'status',v_message));
    end;
  end loop;
  return jsonb_build_object('items',v_results);
end $$;
revoke all on function public.confirm_mcp_shift_update_batch(uuid,uuid[]) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.confirm_mcp_shift_update_batch(uuid,uuid[]) to authenticated;

-- Reuse per-proposal authorization and current state, including the
-- original OAuth actor/client/session, exact target and existing feature
-- controls. A blocked member prevents exposing the batch membership.
create function public.get_mcp_shift_update_batch_result(p_organization_id uuid,p_batch_id uuid)
returns jsonb language plpgsql volatile security definer set search_path='' set lock_timeout='5s' as $$
declare b private.mcp_shift_update_batches%rowtype; item record; r jsonb; rows jsonb:='[]'::jsonb;
begin
 perform private.assert_mcp_shift_read(p_organization_id);
 select * into b from private.mcp_shift_update_batches where id=p_batch_id and organization_id=p_organization_id
   and actor_id=auth.uid() and oauth_client_id::text=auth.jwt()->>'client_id' and oauth_session_id::text=auth.jwt()->>'session_id' for share;
 if not found then return null;end if;
 for item in select i.position,i.proposal_id,i.last_attempt_status,i.last_attempt_at,p.shift_id
   from private.mcp_shift_update_batch_items i join private.mcp_shift_update_proposals p on p.id=i.proposal_id
   where i.batch_id=b.id order by i.position loop
   r:=public.get_mcp_shift_update_result(p_organization_id,item.proposal_id);
   if r is null then return null;end if;
   if r->>'status'='updated' and r->>'shift_id' is distinct from item.shift_id::text then return null;end if;
   rows:=rows||jsonb_build_array(jsonb_build_object('position',item.position,'shift_id',item.shift_id,
     'proposal_id',item.proposal_id,'last_attempt_status',item.last_attempt_status,'last_attempt_at',item.last_attempt_at,
     'state',r->>'status','google_sync_status',r->'google_sync_status'));
 end loop;
 return jsonb_build_object('batch_id',b.id,'items',rows,'count',jsonb_array_length(rows));
end$$;
revoke all on function public.get_mcp_shift_update_batch_result(uuid,uuid) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.get_mcp_shift_update_batch_result(uuid,uuid) to mcp_import;
notify pgrst,'reload schema';
