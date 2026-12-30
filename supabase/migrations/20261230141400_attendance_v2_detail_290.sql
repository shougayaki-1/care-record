-- Bridge an explicitly assigned extension to one independent review.
-- The new approval records only the proposed difference. The provision,
-- claim and burden confirmation are never modified by this decision.
create table private.attendance_v2_extension_links (
 decision_id uuid primary key references private.attendance_v2_published_comparisons(decision_id),
 ticket uuid not null unique references private.attendance_v2_workflow_cases(ticket)
);
alter table private.attendance_v2_extension_links enable row level security;
alter table private.attendance_v2_extension_links force row level security;
revoke all on private.attendance_v2_extension_links from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_extension_links before update or delete or truncate on private.attendance_v2_extension_links
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_submit_extension_review()
returns trigger language plpgsql security invoker set search_path='' as $$
declare c private.attendance_v2_workflow_cases%rowtype; x private.attendance_v2_visit_comparison_requests%rowtype;
begin
 select a.* into c from private.attendance_v2_extension_links l join private.attendance_v2_workflow_cases a using(ticket)
  where l.decision_id=new.decision_id for update of a;
 if not found or new.destination<>'ancillary' then return new;end if;
 select * into strict x from private.attendance_v2_visit_comparison_requests where source_version=c.source_version;
 if auth.uid() is distinct from c.actor_id or private.attendance_v2_workflow_current(c) is not true
  or not exists(select from private.attendance_v2_published_comparisons p where p.decision_id=new.decision_id
   and (p.organization_id,p.actor_id,p.worker_id,p.employer_id,p.assignment_version,p.grant_version,p.mode_version,p.effective_day)
   =(c.organization_id,c.actor_id,c.worker_id,c.employer_id,c.assignment_version,c.grant_version,c.mode_version,c.effective_day)
   and p.purpose='visit_extension' and p.measures=array[x.provided,x.ancillary]::bigint[])
  then raise exception 'invalid evidence';end if;
 insert into private.attendance_v2_workflow_events(ticket,actor_id,action) values(c.ticket,c.actor_id,'submit');
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
 values(c.organization_id,auth.uid(),'attendance_v2.workflow.submit','attendance_v2_workflow_case',c.ticket::text,'success');
 return new;
end$$;
create trigger submit_extension after insert on private.attendance_v2_extension_review_queue
 for each row execute function private.attendance_v2_submit_extension_review();

create function private.attendance_v2_check_extension_review()
returns trigger language plpgsql security invoker set search_path='' as $$
declare ext uuid;
begin
 select decision_id into ext from private.attendance_v2_extension_links where ticket=new.ticket;
 if not found then return new;end if;
 perform 1 from private.attendance_v2_published_comparisons where decision_id=ext and expires_at>clock_timestamp() for share;
 if not found or exists(select from private.attendance_v2_comparison_withdrawals where decision_id=ext)
  or not exists(select from private.attendance_v2_extension_review_queue where decision_id=ext and destination='ancillary')
  then raise exception 'pending correction';end if;
 return new;
end$$;
create trigger check_extension before insert on private.attendance_v2_workflow_events
 for each row when (new.action in ('approve','submit')) execute function private.attendance_v2_check_extension_review();
revoke all on function private.attendance_v2_check_extension_review(),private.attendance_v2_submit_extension_review()
 from public,anon,authenticated,service_role,mcp_import;
