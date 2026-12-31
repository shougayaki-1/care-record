-- X02. Preserve the approved visit. A proposal never changes a work record,
-- billing, or the ability to submit the provision record.
create table private.attendance_v2_extension_proposals (
 decision_id uuid primary key references private.attendance_v2_published_comparisons(decision_id),
 reason text not null check(reason in ('ancillary_work','service_extension_or_error','other')),
 recorded_at timestamptz not null default clock_timestamp()
);
alter table private.attendance_v2_extension_proposals enable row level security;
alter table private.attendance_v2_extension_proposals force row level security;
revoke all on private.attendance_v2_extension_proposals from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_extension before update or delete or truncate on private.attendance_v2_extension_proposals
 for each statement execute function private.attendance_v2_privilege_immutable();

create function public.attendance_v2_own_extension_proposal(p_org uuid,p_mode bigint,p_grant bigint,p_decision uuid,p_reason text default null)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare evidence jsonb; saved text; provided bigint; extra bigint;
begin
 if p_reason is not null and p_reason not in ('ancillary_work','service_extension_or_error','other') then return null;end if;
 evidence:=public.read_attendance_v2_published_comparison(p_org,p_mode,p_grant,p_decision);
 if evidence->>'purpose' is distinct from 'visit_extension' or jsonb_array_length(evidence->'measures')<>2 then return null;end if;
 provided:=(evidence#>>'{measures,0}')::bigint; extra:=(evidence#>>'{measures,1}')::bigint;
 if provided<=0 or extra<=0 or provided+extra>86400 then return null;end if;
 if p_reason is not null then
  insert into private.attendance_v2_extension_proposals(decision_id,reason)
   values(p_decision,p_reason) on conflict do nothing;
  if found then
   insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
    values(p_org,auth.uid(),'attendance_v2.extension.propose','attendance_v2_comparison',p_decision::text,'success');
  end if;
 end if;
 select reason into saved from private.attendance_v2_extension_proposals where decision_id=p_decision;
 if public.read_attendance_v2_published_comparison(p_org,p_mode,p_grant,p_decision) is distinct from evidence then
  raise exception using errcode='40001',message='publication changed';end if;
 return jsonb_build_object('provided',provided,'extra',extra,'reason',saved);
end$$;
revoke all on function public.attendance_v2_own_extension_proposal(uuid,bigint,bigint,uuid,text)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.attendance_v2_own_extension_proposal(uuid,bigint,bigint,uuid,text) to authenticated;
