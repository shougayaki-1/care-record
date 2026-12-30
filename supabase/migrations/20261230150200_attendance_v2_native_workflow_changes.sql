-- Every affected comparison must be re-approved from a fresh authority and
-- source. Keep the original, its compensating postings and the causal edge.
-- No trigger on V1 records, and no inference of leave, billing or pay terms.
create index attendance_v2_workflow_subject_day
  on private.attendance_v2_workflow_cases(organization_id,employer_id,worker_id,effective_day);
create table private.attendance_v2_reassessment (
  ticket uuid primary key references private.attendance_v2_workflow_cases(ticket),
  source_kind text not null check(source_kind in ('visit','schedule','manual','revision','reopen','close','payroll')),
  source_revision bigint not null check(source_revision>0),
  recorded_at timestamptz not null default clock_timestamp()
);
alter table private.attendance_v2_reassessment enable row level security;
alter table private.attendance_v2_reassessment force row level security;
revoke all on private.attendance_v2_reassessment from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_reassessment before update or delete or truncate on private.attendance_v2_reassessment
  for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_reassess_on_change()
returns trigger language plpgsql security invoker set search_path='' as $$
declare
  org uuid; employer uuid; worker uuid; work_day date; first_day date;
  kind text:=tg_argv[0]; rev bigint; selected uuid;
begin
  case kind
    when 'visit' then
      select new.organization_id,new.employer_id,new.worker_id,new.work_date,new.revision
        into org,employer,worker,work_day,rev;
    when 'manual' then
      if new.state<>'approved' then return new; end if;
      select new.organization_id,new.employer_id,new.worker_id,new.work_date,new.version
        into org,employer,worker,work_day,rev;
    when 'revision' then
      if new.action<>'approve' then return new; end if;
      select s.organization_id,s.employer_id,s.worker_id,s.work_date,new.version
        into strict org,employer,worker,work_day,rev from private.attendance_v2_manual_initial_submissions s
        where s.revision=new.initial_revision and s.organization_id=new.organization_id;
    when 'schedule' then
      select p.organization_id,p.employer_id,p.worker_id,p.work_date,new.version
        into strict org,employer,worker,work_day,rev from private.attendance_v2_schedule_proposals p
        where p.proposal_id=new.proposal_id;
    when 'reopen' then
      select new.organization_id,new.employer_id,new.worker_id,new.corrected_work_date,new.reopened_head_version
        into org,employer,worker,work_day,rev;
    when 'close' then
      select new.organization_id,new.employer_id,new.worker_id,new.period_start,new.result_version
        into org,employer,worker,work_day,rev;
    when 'payroll' then
      select a.organization_id,a.employer_id,a.worker_id,a.period_start,new.close_result_version
        into strict org,employer,worker,work_day,rev from private.attendance_v2_month_close_artifacts a
        where a.result_version=new.close_result_version;
  end case;
  first_day:=date_trunc('month',work_day::timestamp)::date;
  for selected in
    select c.ticket from private.attendance_v2_workflow_cases c
    where (c.organization_id,c.employer_id,c.worker_id)=(org,employer,worker)
      and c.effective_day>=first_day and c.effective_day<first_day+interval '1 month'
      and case c.purpose
        when 'leave_effect' then kind in ('schedule','manual','revision','visit') and c.effective_day=work_day
        when 'visit_comparison' then kind='visit' and c.effective_day=work_day
        when 'work_limit' then kind<>'payroll'
        when 'gross_lines' then kind<>'schedule'
        else false end
      and not exists(select from private.attendance_v2_workflow_revocations r where r.ticket=c.ticket)
      and not exists(select from private.attendance_v2_workflow_events e where e.ticket=c.ticket and e.action in ('cancel','reject'))
    order by c.ticket for update of c
  loop
    insert into private.attendance_v2_workflow_revocations(ticket) values(selected) on conflict do nothing;
    if found then
      insert into private.attendance_v2_reassessment(ticket,source_kind,source_revision) values(selected,kind,rev);
    end if;
  end loop;
  return new;
end$$;
revoke all on function private.attendance_v2_reassess_on_change() from public,anon,authenticated,service_role,mcp_import;
create trigger reassess_after_visit after insert on private.attendance_v2_visit_duty_declarations
  for each row execute function private.attendance_v2_reassess_on_change('visit');
create trigger reassess_after_manual after insert on private.attendance_v2_manual_initial_reviews
  for each row execute function private.attendance_v2_reassess_on_change('manual');
create trigger reassess_after_revision after insert on private.attendance_v2_manual_revision_events
  for each row execute function private.attendance_v2_reassess_on_change('revision');
create trigger reassess_after_schedule after insert on private.attendance_v2_schedule_versions
  for each row execute function private.attendance_v2_reassess_on_change('schedule');
create trigger reassess_after_reopen after insert on private.attendance_v2_month_reopen_events
  for each row execute function private.attendance_v2_reassess_on_change('reopen');
create trigger reassess_after_close after insert on private.attendance_v2_month_close_artifacts
  for each row execute function private.attendance_v2_reassess_on_change('close');
create trigger reassess_after_payroll after insert on private.attendance_v2_ordinary_payroll_results
  for each row execute function private.attendance_v2_reassess_on_change('payroll');
