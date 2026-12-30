-- #301. Only #286's connector gate may invoke this provider. OAuth identity
-- does not impersonate a web session. Retain the same current publication,
-- canonical assignment and independent payroll visibility checks as the web.
create function private.attendance_v2_connector_gross(
 p_org uuid,p_actor uuid,p_resource uuid,p_mode bigint,p_grant bigint)
returns jsonb language plpgsql volatile security invoker set search_path='' as $$
declare r private.attendance_v2_published_comparisons%rowtype; staff uuid; person record;
begin
 if auth.role() is distinct from 'mcp_import' or p_actor is distinct from auth.uid()
   or private.is_mcp_oauth_active() is not true or current_setting('transaction_isolation')<>'read committed'
   then return null;end if;
 select * into r from private.attendance_v2_published_comparisons
 where (decision_id,organization_id,actor_id,mode_version,grant_version,purpose)=
  (p_resource,p_org,p_actor,p_mode,p_grant,'gross_lines')
  and cardinality(measures)=13 and recorded_at<=clock_timestamp() and expires_at>clock_timestamp() for share;
 if not found or exists(select from private.attendance_v2_comparison_withdrawals where decision_id=r.decision_id)
  then return null;end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=r.employer_id for share;
 if not found then return null;end if;
 select g.staff_id into staff from private.attendance_v2_self_read_grants g
 join private.attendance_v2_office_controls c on c.organization_id=g.organization_id
 join public.organization_members m on (m.id,m.organization_id,m.user_id)=(g.membership_id,g.organization_id,g.actor_id)
 join public.staffs s on (s.id,s.organization_id,s.user_id)=(g.staff_id,g.organization_id,g.actor_id)
 where (g.organization_id,g.actor_id,g.grant_version,c.state_version)=(p_org,p_actor,p_grant,p_mode)
   and g.revoked_at is null and c.mode='formal' and s.deleted_at is null and s.archived_at is null
 for share of g,c,m,s;
 if not found or exists(
   select from (select enabled,recorded_at from private.attendance_v2_own_payroll_visibility
     where organization_id=p_org order by version desc limit 1) policy
   where not policy.enabled or r.recorded_at<=policy.recorded_at
 ) then return null;end if;
 select * into strict person from private.attendance_v2_actual_source_person_day(p_org,staff,p_actor,r.effective_day,clock_timestamp());
 if (person.employer_id,person.worker_id,(person.version_pins->>'assignment')::bigint)
  is distinct from (r.employer_id,r.worker_id,r.assignment_version) or r.expires_at<=clock_timestamp()
  or r.measures[13] is distinct from (r.measures[1]+r.measures[2]+r.measures[5]+r.measures[8]+r.measures[11]+r.measures[12])
  then return null;end if;
 return jsonb_build_object('grossYen',r.measures[13]);
exception when no_data_found or too_many_rows then return null;
end$$;
revoke all on function private.attendance_v2_connector_gross(uuid,uuid,uuid,bigint,bigint)
 from public,anon,authenticated,service_role,mcp_import;
