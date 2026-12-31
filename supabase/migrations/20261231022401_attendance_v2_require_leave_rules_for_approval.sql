-- #299: new workflow approvals require known rules. Existing approvals,
-- cancellations, function permissions and independent publications are unchanged.
create or replace function private.attendance_v2_leave_adopt()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare c private.attendance_v2_workflow_cases%rowtype; l private.attendance_v2_leave_lots%rowtype;
 r private.attendance_v2_leave_rules%rowtype; v bigint;
begin
 select * into c from private.attendance_v2_workflow_cases where source_version=new.source_version and purpose='leave_effect';
 -- Published comparisons without a workflow predate the rule-based
 -- application path. Do not retroactively change them or their reversals.
 if not found then return new;end if;
 select * into r from private.attendance_v2_leave_rules where ticket=c.ticket;
 if not found then
   raise check_violation using constraint='attendance_v2_leave_workflow_rules_required';
 end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=c.employer_id for no key update;
 select * into strict l from private.attendance_v2_leave_lots where ticket=c.ticket;
 if r.full_day is not true or r.hire_date>l.valid_from or r.recorded_at>clock_timestamp()
  or (l.leave_kind='custom' and not exists(select from private.attendance_v2_custom_leave_types x
       where (x.employer_id,x.leave_type_id,x.policy_version)=(c.employer_id,r.leave_type_id,r.policy_version)))
  or (l.leave_kind='statutory' and r.custom_mandate is not null)
  or exists(select from private.attendance_v2_leave_effect_sources s
   join private.attendance_v2_workflow_cases a on a.source_version=s.source_version
   where (a.employer_id,a.worker_id,a.effective_day)=(c.employer_id,c.worker_id,c.effective_day)
   and a.ticket<>c.ticket and not exists(select from private.attendance_v2_comparison_cancellations z where z.source_version=s.source_version))
  or (r.previous_ticket is not null and not exists(select 1 from private.attendance_v2_workflow_cases a
      join private.attendance_v2_comparison_cancellations z on z.source_version=a.source_version
      where (a.ticket,a.employer_id,a.worker_id,a.organization_id,a.effective_day)
            =(r.previous_ticket,c.employer_id,c.worker_id,c.organization_id,c.effective_day)))
  then raise check_violation;end if;
 -- A grant revision is a single balance. Even concurrent applications
 -- for different dates cannot draw twice from the same prior snapshot.
 if exists(select from private.attendance_v2_leave_effect_sources y
    join private.attendance_v2_workflow_cases k on k.source_version=y.source_version
    where k.employer_id=c.employer_id and k.worker_id=c.worker_id and y.grant_revision=new.grant_revision
      and y.source_version<>new.source_version and not exists(
       select from private.attendance_v2_comparison_cancellations a where a.source_version=y.source_version))
   then raise check_violation;end if;
 if r.native_sources then
   v:=private.attendance_v2_leave_native_version(c,new);
   if v is null then raise check_violation;end if;
   insert into private.attendance_v2_leave_adoptions(source_version,schedule_version,selection_id)
    values(new.source_version,v,new.payroll_revision);
 end if;
 return new;
end $$;
