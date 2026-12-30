-- Restrict the inbox to the same person and disclosure checks as each link.
-- No amounts, claimant, or origin identifiers leave the function.
create index attendance_v2_comparison_actor on private.attendance_v2_published_comparisons
 (organization_id,actor_id,mode_version,grant_version,recorded_at desc,decision_id);
create function public.list_attendance_v2_own_comparisons(p_org uuid,p_mode bigint,p_grant bigint)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare r record; item jsonb; items jsonb:='[]'::jsonb; deadline timestamptz:='infinity'::timestamptz;
begin
 if auth.uid() is null or auth.role() is distinct from 'authenticated' or auth.jwt()->>'client_id' is not null
   or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 for r in select p.decision_id,p.expires_at from private.attendance_v2_published_comparisons p
   where (p.organization_id,p.actor_id,p.mode_version,p.grant_version)=(p_org,auth.uid(),p_mode,p_grant)
   and p.recorded_at<=clock_timestamp() and p.expires_at>clock_timestamp()
   and not exists(select from private.attendance_v2_comparison_withdrawals w where w.decision_id=p.decision_id)
   order by p.recorded_at desc,p.decision_id limit 10
 loop
  item:=public.read_attendance_v2_published_comparison(p_org,p_mode,p_grant,r.decision_id);
  if item is not null then
   deadline:=least(deadline,r.expires_at);
   items:=items||jsonb_build_array(jsonb_build_object('decision',r.decision_id,'day',item->'day','purpose',item->'purpose'));
  end if;
 end loop;
 if deadline<=clock_timestamp() or private.attendance_v2_privilege_session_at(clock_timestamp()) is not true then return null;end if;
 return items;
end$$;
revoke all on function public.list_attendance_v2_own_comparisons(uuid,bigint,bigint)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.list_attendance_v2_own_comparisons(uuid,bigint,bigint) to authenticated;
