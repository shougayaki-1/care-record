-- Bind every optional ledger column to an explicit typed result field.
-- The comparison ledger is installed separately. Keep the base branch usable
-- on its own. If an installed ledger cannot be read, never assume an empty set.
create or replace function private.attendance_v2_identity_comparison_history(p_org uuid)
returns table(org uuid,employer uuid,office uuid,worker uuid,starts date,ends date,category text,step text,ref text,actor uuid,at_time timestamptz)
language plpgsql stable security invoker set search_path='' as $$
declare
 cases constant regclass := to_regclass('private.attendance_v2_workflow_cases');
 events constant regclass := to_regclass('private.attendance_v2_workflow_events');
 published constant regclass := to_regclass('private.attendance_v2_published_comparisons');
begin
 if (cases is null) <> (events is null) then
  raise data_exception using message='incomplete comparison ledger';
 end if;
 if cases is not null then
  for org,employer,office,worker,starts,ends,category,step,ref,actor,at_time
  in execute pg_catalog.format($q$
    select c.organization_id,c.employer_id,null::uuid,c.worker_id,c.effective_day,c.effective_day+1,
      'comparison'::text,e.action,e.event_id::text,e.actor_id,e.recorded_at
    from %s c join %s e using(ticket)
    where c.organization_id=$1 and e.action in ('approve','reject')
  $q$,cases,events) using p_org loop
   return next;
  end loop;
 end if;
 if published is not null then
  for org,employer,office,worker,starts,ends,category,step,ref,actor,at_time
  in execute pg_catalog.format($q$
    select c.organization_id,c.employer_id,null::uuid,c.worker_id,c.effective_day,c.effective_day+1,
      'comparison'::text,'release'::text,c.decision_id::text,c.actor_id,c.recorded_at
    from %s c where c.organization_id=$1
  $q$,published) using p_org loop
   return next;
  end loop;
 end if;
end $$;
revoke all on function private.attendance_v2_identity_comparison_history(uuid) from public,anon,authenticated,service_role,mcp_import;
