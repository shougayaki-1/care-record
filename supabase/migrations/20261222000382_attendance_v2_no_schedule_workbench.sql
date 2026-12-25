-- Same exact day/worker grant as the existing schedule workbench. This
-- reader is separate so an unavailable shift row never becomes a zero plan.
create function private.attendance_v2_schedule_no_assignment_workbench(p_org uuid,p_day date)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare t timestamptz:=clock_timestamp(); ids bigint[]; g record; s jsonb; h uuid;
  prior private.attendance_v2_schedule_proposals%rowtype; pending private.attendance_v2_schedule_proposals%rowtype;
  version_row private.attendance_v2_schedule_versions%rowtype; source jsonb; card jsonb; cards jsonb:='[]'::jsonb;
begin
  if not private.attendance_v2_schedule_browser(p_org,t) or p_day is null or p_day not between date '1000-01-01' and date '9999-12-30'
    or private.get_member_shift_action_scope(p_org,auth.uid(),'view') is distinct from 'all' then return null; end if;
  select array_agg(q.grant_version order by q.grant_version) into ids from private.attendance_v2_schedule_grants(p_org,p_day,t) q;
  if ids is null then return null; end if;
  for g in select x.version,x.operation from private.attendance_v2_privilege_events x where x.version=any(ids) order by x.version loop
    s:=private.attendance_v2_schedule_grant(p_org,g.version,p_day,g.operation,auth.uid(),clock_timestamp());
    if s is null then return null; end if;
    h:=private.attendance_v2_schedule_head(p_org,s,p_day);
    source:=private.attendance_v2_schedule_absence_source(p_org,s,p_day);
    if source is null or not private.attendance_v2_schedule_absence_successor(h,p_org,s,p_day) then continue; end if;
    select * into prior from private.attendance_v2_schedule_proposals x where x.proposal_id=h;
    select * into version_row from private.attendance_v2_schedule_versions x where x.proposal_id=h;
    if h is not null and prior.worker_person_id is distinct from (s->>'workerPerson')::uuid then return null; end if;
    select * into pending from private.attendance_v2_schedule_proposals p where
      (p.organization_id,p.employer_id,p.office_id,p.worker_id,p.work_date,p.mode_version,p.binding_version,p.office_binding_version)
        =(p_org,(s->>'employer')::uuid,(s->>'office')::uuid,(s->>'worker')::uuid,p_day,(s->>'modeVersion')::bigint,
        (s->>'bindingVersion')::bigint,(s->>'officeBindingVersion')::bigint)
      and p.source_snapshot->>'kind'='no-schedule' and p.source_snapshot-'reason'=source
      and p.previous_proposal_id is not distinct from h and p.expires_at>clock_timestamp()
      and private.get_member_shift_action_scope(p_org,p.proposer_actor_id,'view')='all'
      and private.attendance_v2_schedule_grant(p_org,p.proposer_grant_version,p_day,'attendance-schedule-propose',p.proposer_actor_id,clock_timestamp()) is not null
      and not exists(select 1 from private.attendance_v2_schedule_versions v where v.proposal_id=p.proposal_id)
      order by p.proposed_at desc,p.proposal_id limit 1;
    card:=jsonb_build_object('grantVersion',g.version,'workerLabel',s->'workerLabel','officeLabel',s->'officeLabel','day',to_char(p_day,'YYYY-MM-DD'),
      'previous',case when h is not null then jsonb_build_object('version',version_row.version,'plan',private.attendance_v2_schedule_projection(prior.source_snapshot),
        'proposedAt',prior.proposed_at,'confirmedAt',version_row.confirmed_at) end);
    if g.operation='attendance-schedule-propose' and pending.proposal_id is null then
      card:=card||jsonb_build_object('action','propose-absence','absencePin',private.attendance_v2_schedule_digest(source),'expectedPrevious',h);
    elsif g.operation='attendance-schedule-confirm' and private.attendance_v2_schedule_absence_reviewable(pending,s,clock_timestamp()) then
      card:=card||jsonb_build_object('action','confirm-absence','proposalId',pending.proposal_id,'reviewId',pending.review_id,
        'proposedAt',pending.proposed_at,'expiresAt',pending.expires_at,'reason',pending.source_snapshot->'reason',
        'canReauthenticateWithPassword',public.current_user_has_password());
    else card:=card||jsonb_build_object('action','none'); end if;
    cards:=cards||jsonb_build_array(card);
  end loop;
  t:=clock_timestamp();
  if not private.attendance_v2_schedule_browser(p_org,t) or private.get_member_shift_action_scope(p_org,auth.uid(),'view') is distinct from 'all'
    or ids is distinct from (select array_agg(q.grant_version order by q.grant_version) from private.attendance_v2_schedule_grants(p_org,p_day,t) q)
  then return null; end if;
  return jsonb_build_object('day',to_char(p_day,'YYYY-MM-DD'),'cards',cards);
end $$;

create function public.read_attendance_v2_schedule_no_assignment_day(p_organization_id uuid,p_work_date date)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare first_result jsonb;
begin
  first_result:=private.attendance_v2_schedule_no_assignment_workbench(p_organization_id,p_work_date);
  if first_result is null or first_result is distinct from private.attendance_v2_schedule_no_assignment_workbench(p_organization_id,p_work_date) then return null; end if;
  return first_result;
exception when serialization_failure or deadlock_detected then return null;
end $$;
revoke all on function private.attendance_v2_schedule_no_assignment_workbench(uuid,date),
  public.read_attendance_v2_schedule_no_assignment_day(uuid,date) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_schedule_no_assignment_day(uuid,date) to authenticated;
