-- #290. A published comparison is valid only for its approved V1 provision.
-- The other three attestations (claim, burden and ancillary work) are never
-- inferred from the report or from a difference between two numbers.
create index attendance_v2_visit_provision_requests on private.attendance_v2_visit_comparison_requests(provision_revision);
create index attendance_v2_visit_provision_sources on private.attendance_v2_visit_comparison_sources(provision_revision);
create function private.attendance_v2_visit_provision_current(
 p_org uuid,p_actor uuid,p_grant bigint,p_day date,p_revision uuid,p_seconds integer
) returns boolean language plpgsql volatile security invoker set search_path='' as $$
declare
 staff uuid; original public.record_versions%rowtype; item jsonb; initial jsonb;
 start_epoch bigint:=extract(epoch from p_day::timestamp at time zone 'Asia/Tokyo')::bigint;
begin
 select g.staff_id into strict staff from private.attendance_v2_self_read_grants g
  where g.organization_id=p_org and g.actor_id=p_actor and g.grant_version=p_grant and g.revoked_at is null;
 select * into strict original from public.record_versions v where v.id=p_revision
  and v.resource_type='report' and v.organization_id=p_org and v.created_at<=clock_timestamp();
 initial:=private.attendance_v2_report_shape(original.snapshot);
 if initial is null or initial->>'id' is distinct from original.resource_id::text
  or coalesce(original.snapshot->'report'->>'status','') not in ('pending','remanded') then return false;end if;
 -- #212 supplies the accessible, independently approved, ordered version pair.
 select e into strict item from jsonb_array_elements(private.attendance_v2_read_v1_service_source_day(
  p_org,staff,p_day,clock_timestamp())->'visits') e where e->>'reportId'=original.resource_id::text;
 if (item->>'endSecond')::bigint-(item->>'startSecond')::bigint is distinct from p_seconds::bigint
    or (item->>'startSecond')::bigint<start_epoch or (item->>'endSecond')::bigint>start_epoch+86400
    then return false;end if;
 if item->>'sourceRevisionId'=p_revision::text then return true;end if;
 -- A fresh V1 approval after a note-only change is sufficient. No return
 -- to the original value after a material edit, cancellation or transfer.
 return exists(select from public.record_versions v where v.id=(item->>'sourceRevisionId')::uuid
    and v.resource_id=original.resource_id and v.organization_id=p_org and v.resource_type='report'
    and v.version_number>original.version_number
    and private.attendance_v2_report_shape(v.snapshot)=initial)
   and exists(select from public.record_versions v where v.resource_id=original.resource_id
    and v.resource_type='report' and v.organization_id=p_org and v.version_number=original.version_number+1
    and v.actor_id<>original.actor_id and v.snapshot->>'status'='approved'
    and v.snapshot->>'approved_by'=v.actor_id::text and not v.snapshot?'report')
   and not exists(select from public.record_versions v where v.resource_id=original.resource_id
     and v.resource_type='report' and v.version_number>original.version_number and
       (v.organization_id is distinct from p_org or coalesce(v.snapshot->'report'->>'deleted_at',v.snapshot->>'deleted_at') is not null
       or (v.snapshot?'report' and private.attendance_v2_report_shape(v.snapshot) is distinct from initial)));
exception when no_data_found or too_many_rows or data_exception then return false;
end$$;

-- Reuse the same authorization and checks both before and after the decision.
alter function private.attendance_v2_workflow_current(private.attendance_v2_workflow_cases)
 rename to attendance_v2_workflow_authorized;
create function private.attendance_v2_workflow_current(c private.attendance_v2_workflow_cases)
returns boolean language plpgsql volatile security invoker set search_path='' as $$
begin
 if private.attendance_v2_workflow_authorized(c) is not true then return false;end if;
 if c.purpose<>'visit_comparison' then return true;end if;
 return exists(select from private.attendance_v2_visit_comparison_requests x
  where x.source_version=c.source_version and private.attendance_v2_visit_provision_current(
   c.organization_id,c.actor_id,c.grant_version,c.effective_day,x.provision_revision,x.provided));
end$$;

-- Retain all local disclosure checks, including optional payroll visibility.
-- A rejected read rolls back the old reader's success audit in this block.
alter function public.read_attendance_v2_published_comparison(uuid,bigint,bigint,uuid) set schema private;
alter function private.read_attendance_v2_published_comparison(uuid,bigint,bigint,uuid) security invoker;
revoke all on function private.read_attendance_v2_published_comparison(uuid,bigint,bigint,uuid)
 from public,anon,authenticated,service_role,mcp_import;
create function public.read_attendance_v2_published_comparison(p_org uuid,p_mode bigint,p_grant bigint,p_decision uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare value jsonb; active boolean;
begin
 value:=private.read_attendance_v2_published_comparison(p_org,p_mode,p_grant,p_decision);
 if value is null then return null;end if;
 if value->>'purpose'='visit_comparison' then
  select private.attendance_v2_visit_provision_current(p_org,auth.uid(),p_grant,p.effective_day,x.provision_revision,x.provided)
   into active from private.attendance_v2_published_comparisons p
   join private.attendance_v2_visit_comparison_sources x using(source_version)
   where p.decision_id=p_decision and p.organization_id=p_org and p.actor_id=auth.uid()
   and p.measures=array[x.provided,x.billed,x.confirmed_burden,x.ancillary,x.provided+x.ancillary]::bigint[];
 elsif value->>'purpose'='visit_extension' then
  select private.attendance_v2_workflow_current(c)
   into active from private.attendance_v2_extension_links l
   join private.attendance_v2_workflow_cases c using(ticket)
   join private.attendance_v2_visit_comparison_requests x using(source_version)
   where l.decision_id=p_decision and c.actor_id=auth.uid() and c.organization_id=p_org
    and c.grant_version=p_grant and c.mode_version=p_mode and c.effective_day=(value->>'day')::date
    and value->'measures'=jsonb_build_array(x.provided,x.ancillary);
 else return value;
 end if;
 if active is not true then raise exception using errcode='P0290',message='visit comparison unavailable';end if;
 return value;
exception when sqlstate 'P0290' then return null;
end$$;
revoke all on function public.read_attendance_v2_published_comparison(uuid,bigint,bigint,uuid)
 from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_published_comparison(uuid,bigint,bigint,uuid) to authenticated;

-- Observe the existing #455 sweep, never the V1 save. Only a later material
-- version of the exact report retires its cases. Keep the prior approval,
-- a single causal version and the existing cancellation audit.
create table private.attendance_v2_visit_comparison_retirements (
 source_version uuid primary key,
 provision_revision uuid not null references public.record_versions(id),
 changed_revision uuid not null references private.attendance_v2_report_observations(revision_id),
 recorded_at timestamptz not null default clock_timestamp(),
 check(provision_revision<>changed_revision)
);
alter table private.attendance_v2_visit_comparison_retirements enable row level security;
alter table private.attendance_v2_visit_comparison_retirements force row level security;
revoke all on private.attendance_v2_visit_comparison_retirements from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_visit_retirements before update or delete or truncate on private.attendance_v2_visit_comparison_retirements
 for each statement execute function private.attendance_v2_privilege_immutable();
create function private.attendance_v2_retire_changed_visits()
returns trigger language plpgsql security invoker set search_path='' as $$
declare t record;
begin
 for t in
  with earlier as materialized (
   select v.id from public.record_versions v join public.record_versions next_revision
    on next_revision.id=new.revision_id and v.version_number<next_revision.version_number
   where v.resource_id=new.report_id and v.resource_type='report' and v.organization_id=new.organization_id
  )
  select x.source_version,x.provision_revision,c.ticket
   from earlier v join private.attendance_v2_visit_comparison_requests x on v.id=x.provision_revision
   join private.attendance_v2_workflow_cases c using(source_version)
   where c.organization_id=new.organization_id and c.purpose='visit_comparison'
    and not exists(select from private.attendance_v2_workflow_revocations where ticket=c.ticket)
  union all
  select x.source_version,x.provision_revision,null::uuid
   from earlier v join private.attendance_v2_visit_comparison_sources x on v.id=x.provision_revision
   join private.attendance_v2_comparison_intakes i using(source_version)
   where i.organization_id=new.organization_id and i.purpose='visit_comparison'
    and not exists(select from private.attendance_v2_workflow_cases where source_version=x.source_version)
  order by 3,1
 loop
  if t.ticket is not null then
   perform 1 from private.attendance_v2_workflow_cases where ticket=t.ticket for update;
  end if;
  if exists(select from private.attendance_v2_comparison_cancellations where source_version=t.source_version)
   or exists(select from private.attendance_v2_workflow_events where ticket=t.ticket and action in ('cancel','reject'))
   then continue;end if;
  insert into private.attendance_v2_visit_comparison_retirements(source_version,provision_revision,changed_revision)
   values(t.source_version,t.provision_revision,new.revision_id) on conflict do nothing;
  if not found then continue;end if;
  if t.ticket is null then
   insert into private.attendance_v2_comparison_cancellations(source_version,cancellation_basis)
    values(t.source_version,gen_random_uuid()) on conflict do nothing;
  else
   insert into private.attendance_v2_workflow_revocations(ticket) values(t.ticket) on conflict do nothing;
   insert into private.attendance_v2_comparison_withdrawals(decision_id)
    select l.decision_id from private.attendance_v2_extension_links l where l.ticket=t.ticket on conflict do nothing;
  end if;
 end loop;
 return new;
end$$;
create trigger retire_changed_visits after insert on private.attendance_v2_report_observations
 for each row when(new.changed) execute function private.attendance_v2_retire_changed_visits();
revoke all on function private.attendance_v2_visit_provision_current(uuid,uuid,bigint,date,uuid,integer),
 private.attendance_v2_workflow_current(private.attendance_v2_workflow_cases),
 private.attendance_v2_workflow_authorized(private.attendance_v2_workflow_cases),
 private.attendance_v2_retire_changed_visits() from public,anon,authenticated,service_role,mcp_import;
