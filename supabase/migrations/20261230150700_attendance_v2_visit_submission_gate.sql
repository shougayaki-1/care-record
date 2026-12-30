-- #290 Internal decisions from independent reconciliation. Never grants a
-- submission, review or closing right. No public writer or V1 trigger.
create table private.attendance_v2_visit_submission_gates (
  version bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations,
  employer_id uuid not null references private.attendance_v2_identity_employers,
  office_id uuid not null, worker_id uuid not null, work_date date not null check(isfinite(work_date)),
  mode_version bigint not null check(mode_version>0),
  basis_id uuid not null unique, reviewer_person_id uuid not null,
  disposition text not null check(disposition in ('pending','restrict','exception','resolved')),
  source_pin text not null check(source_pin~'^[0-9a-f]{64}$'),
  request_id uuid unique, approved_submission jsonb, reason_id uuid, expires_at timestamptz,
  recorded_at timestamptz not null default clock_timestamp(),
  check(case when disposition='exception' then request_id is not null and reason_id is not null
    and approved_submission is not null and jsonb_typeof(approved_submission)='object' and expires_at is not null and isfinite(expires_at) and expires_at>recorded_at
    else approved_submission is null and request_id is null and reason_id is null and expires_at is null end)
);
create index attendance_v2_visit_gate_scope on private.attendance_v2_visit_submission_gates
 (organization_id,employer_id,office_id,worker_id,work_date,version desc);
alter table private.attendance_v2_visit_submission_gates enable row level security;
alter table private.attendance_v2_visit_submission_gates force row level security;
revoke all on private.attendance_v2_visit_submission_gates from public,anon,authenticated,service_role,mcp_import;
revoke all on sequence private.attendance_v2_visit_submission_gates_version_seq from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_submission_gate before update or delete or truncate on private.attendance_v2_visit_submission_gates
 for each statement execute function private.attendance_v2_privilege_immutable();

-- Reject out-of-order decisions after waiting for the same employer as the
-- native write. A stale source can never release an outstanding restriction.
create function private.attendance_v2_guard_visit_submission()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare
 d private.attendance_v2_visit_duty_declarations%rowtype;
 g private.attendance_v2_visit_submission_gates%rowtype;
 issuing boolean:=tg_table_name='attendance_v2_visit_submission_gates';
 reviewing boolean:=tg_table_name='attendance_v2_visit_duty_reviews';
begin
 if current_setting('transaction_isolation')<>'read committed' then raise check_violation; end if;
 if issuing then
   d.organization_id:=new.organization_id; d.employer_id:=new.employer_id;
   d.office_id:=new.office_id; d.worker_id:=new.worker_id; d.work_date:=new.work_date;
 elsif reviewing then
   if new.outcome='returned' then return new; end if;
   select * into strict d from private.attendance_v2_visit_duty_declarations where declaration_id=new.declaration_id;
 else d:=new; end if;
 perform 1 from private.attendance_v2_identity_employers where employer_id=d.employer_id for update;
 select * into g from private.attendance_v2_visit_submission_gates
 where (organization_id,employer_id,office_id,worker_id,work_date)
   =(d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date)
 order by version desc limit 1;
 if issuing then
   if new.version<=g.version then raise check_violation; end if;
   insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,outcome)
   values(d.organization_id,auth.uid(),'attendance_v2.visit_gate.'||new.disposition,
     'attendance_v2_visit_gate',new.basis_id::text,'success');
   return new;
 end if;
 if g.version is null then return new; end if;
 if g.disposition='pending' and not reviewing then return new; end if;
 if g.mode_version<>d.mode_version or g.source_pin<>d.source_pin or g.reviewer_person_id=d.subject_person_id
   then raise check_violation; end if;
 if g.disposition='resolved' then return new; end if;
 if reviewing or g.disposition<>'exception' or g.request_id<>d.request_id or g.approved_submission is distinct from
   jsonb_build_object('actor',d.actor_id,'subject',d.subject_person_id,'previous',d.previous_id,
     'kind',d.duty_kind,'intervals',d.intervals,'complete',d.complete,'grant',d.submit_grant_version)
   or g.expires_at<=clock_timestamp()
   then raise check_violation; end if;
 insert into public.audit_events(organization_id,actor_id,action_type,resource_type,resource_id,request_id,outcome)
 values(d.organization_id,d.actor_id,'attendance_v2.visit_gate.exception_submitted',
   'attendance_v2_visit_gate',g.basis_id::text,d.request_id::text,'success');
 return new;
end$$;
revoke all on function private.attendance_v2_guard_visit_submission() from public,anon,authenticated,service_role,mcp_import;
create trigger check_visit_gate before insert on private.attendance_v2_visit_submission_gates
 for each row execute function private.attendance_v2_guard_visit_submission();
create trigger check_visit_gate before insert on private.attendance_v2_visit_duty_declarations
 for each row execute function private.attendance_v2_guard_visit_submission();
create trigger check_visit_gate before insert on private.attendance_v2_visit_duty_reviews
 for each row execute function private.attendance_v2_guard_visit_submission();
