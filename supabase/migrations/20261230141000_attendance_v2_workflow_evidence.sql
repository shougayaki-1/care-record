-- Separate, source-bound release of numeric evidence. No names, service
-- content, internal source identifiers or cross-person references.
create table private.attendance_v2_workflow_evidence (
 ticket uuid primary key references private.attendance_v2_workflow_cases(ticket),
 disclosure_id uuid not null unique, evidence jsonb not null check(jsonb_typeof(evidence)='object')
);
alter table private.attendance_v2_workflow_evidence enable row level security;
alter table private.attendance_v2_workflow_evidence force row level security;
revoke all on private.attendance_v2_workflow_evidence from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_workflow_evidence before update or delete or truncate on private.attendance_v2_workflow_evidence
 for each statement execute function private.attendance_v2_privilege_immutable();

create function public.read_attendance_v2_workflow_evidence(p_org uuid,p_mode bigint,p_grant bigint,p_decision uuid)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare v jsonb; data jsonb;
begin
 v:=public.read_attendance_v2_published_comparison(p_org,p_mode,p_grant,p_decision);
 if v is null then return null;end if;
 select e.evidence into data from private.attendance_v2_workflow_evidence e
  join private.attendance_v2_workflow_cases c using(ticket)
  join private.attendance_v2_published_comparisons p on p.decision_id=c.ticket and p.source_version=c.source_version
  where e.ticket=p_decision and c.actor_id=auth.uid() and c.organization_id=p_org
   and c.purpose=v->>'purpose' and c.mode_version=p_mode and c.grant_version=p_grant;
 if data is null then return null;end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(p_org,auth.uid(),'attendance_v2.workflow.evidence','attendance_v2_workflow_case',p_decision::text,'success');
 if public.read_attendance_v2_published_comparison(p_org,p_mode,p_grant,p_decision) is distinct from v
   then raise exception using errcode='40001',message='disclosure changed';end if;
 return jsonb_build_object('comparison',v,'evidence',data);
end$$;
revoke all on function public.read_attendance_v2_workflow_evidence(uuid,bigint,bigint,uuid) from public,anon,authenticated,service_role,mcp_import;
grant execute on function public.read_attendance_v2_workflow_evidence(uuid,bigint,bigint,uuid) to authenticated;
