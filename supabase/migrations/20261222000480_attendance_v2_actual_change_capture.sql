-- #455, initial durable capture only. Every appended native V2 actual
-- source change and its receipt commit or roll back together. No V1
-- trigger, new public RPC, worker, scheduled processing, or result writer.
-- Existing rows are NOT backfilled and this is NOT a completeness proof.
create table private.attendance_v2_actual_change_receipts (
  source_kind text not null check (source_kind in (
    'manual-initial','manual-initial-review','manual-revision',
    'nonwork-confirmation','nonwork-withdrawal','visit-declaration','visit-review')),
  source_key text not null,
  organization_id uuid not null,
  employer_id uuid not null,
  office_id uuid not null,
  worker_id uuid not null,
  work_date date not null,
  mode_version bigint not null,
  captured_at timestamptz not null default pg_catalog.clock_timestamp(),
  primary key (source_kind,source_key)
);

-- Exact scoped day lookup; no global monotonically consumed cursor.
-- PostgreSQL allocation/clock order is not transaction commit order.
create index attendance_v2_actual_change_receipts_scope
  on private.attendance_v2_actual_change_receipts
    (organization_id,employer_id,office_id,worker_id,work_date,mode_version);

alter table private.attendance_v2_actual_change_receipts enable row level security;
alter table private.attendance_v2_actual_change_receipts force row level security;
revoke all on private.attendance_v2_actual_change_receipts from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_actual_change_receipts_immutable
  before update or delete or truncate on private.attendance_v2_actual_change_receipts
  for each statement execute function private.attendance_v2_privilege_immutable();

-- This private write is only called as a consequence of the existing
-- immutable source inserts. The key identifies the exact source row, not
-- a user-selected idempotency value or a result/approval generation.
-- A duplicate with identical scope is harmless; a contradiction is never
-- silently accepted (requires integrity remediation).
create function private.attendance_v2_capture_actual_change(
  p_kind text,p_key text,p_org uuid,p_employer uuid,p_office uuid,p_worker uuid,p_day date,p_mode bigint
) returns void language plpgsql volatile security invoker set search_path='' as $$
begin
  insert into private.attendance_v2_actual_change_receipts
    (source_kind,source_key,organization_id,employer_id,office_id,worker_id,work_date,mode_version)
  values (p_kind,p_key,p_org,p_employer,p_office,p_worker,p_day,p_mode)
  on conflict (source_kind,source_key) do nothing;
  if not found and not exists(
    select 1 from private.attendance_v2_actual_change_receipts r
    where (r.source_kind,r.source_key,r.organization_id,r.employer_id,r.office_id,r.worker_id,r.work_date,r.mode_version)
      =(p_kind,p_key,p_org,p_employer,p_office,p_worker,p_day,p_mode)
  ) then
    raise exception using errcode='23514', message='attendance change receipt scope mismatch';
  end if;
end $$;

create function private.attendance_v2_capture_manual_initial()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
  perform private.attendance_v2_capture_actual_change('manual-initial',new.revision::text,
    new.organization_id,new.employer_id,new.office_id,new.worker_id,new.work_date,new.mode_version);
  return new;
end $$;

create function private.attendance_v2_capture_manual_initial_review()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare s record;
begin
  -- Use its immutable FK origin, not reviewer identity or free-form reason.
  select x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date,x.mode_version
    into strict s from private.attendance_v2_manual_initial_submissions x
    where x.revision=new.source_revision;
  if (new.organization_id,new.employer_id,new.office_id,new.worker_id,new.work_date,new.mode_version)
    is distinct from (s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,s.mode_version) then
    raise exception using errcode='23514', message='attendance change source scope mismatch';
  end if;
  perform private.attendance_v2_capture_actual_change('manual-initial-review',new.version::text,
    s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,s.mode_version);
  return new;
end $$;

create function private.attendance_v2_capture_manual_revision()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare s record;
begin
  select x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date,x.mode_version
    into strict s from private.attendance_v2_manual_initial_submissions x
    where x.revision=new.initial_revision;
  if (new.organization_id,new.mode_version) is distinct from (s.organization_id,s.mode_version)
    or not exists(select 1 from private.attendance_v2_manual_initial_reviews r
      where r.version=new.initial_review_version and
        (r.source_revision,r.organization_id,r.employer_id,r.office_id,r.worker_id,r.work_date,r.mode_version)
        =(new.initial_revision,s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,s.mode_version))
    or (new.previous_version is not null and not exists(select 1 from private.attendance_v2_manual_revision_events r
      where r.version=new.previous_version and
        (r.initial_revision,r.initial_review_version,r.organization_id,r.mode_version)
        =(new.initial_revision,new.initial_review_version,new.organization_id,new.mode_version))) then
    raise exception using errcode='23514', message='attendance change source scope mismatch';
  end if;
  perform private.attendance_v2_capture_actual_change('manual-revision',new.version::text,
    s.organization_id,s.employer_id,s.office_id,s.worker_id,s.work_date,s.mode_version);
  return new;
end $$;

create function private.attendance_v2_capture_nonwork_confirmation()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare c record;
begin
  select x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date,x.mode_version
    into strict c from private.attendance_v2_nonwork_cases x where x.case_id=new.case_id;
  perform private.attendance_v2_capture_actual_change('nonwork-confirmation',new.revision::text,
    c.organization_id,c.employer_id,c.office_id,c.worker_id,c.work_date,c.mode_version);
  return new;
end $$;

create function private.attendance_v2_capture_nonwork_withdrawal()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare c record;
begin
  select x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date,x.mode_version
    into strict c from private.attendance_v2_nonwork_cases x where x.case_id=new.case_id;
  -- Withdrawal's exact immutable key is the case UUID (no numeric revision).
  perform private.attendance_v2_capture_actual_change('nonwork-withdrawal',new.case_id::text,
    c.organization_id,c.employer_id,c.office_id,c.worker_id,c.work_date,c.mode_version);
  return new;
end $$;

create function private.attendance_v2_capture_visit_declaration()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
begin
  -- The existing writer only permits a same-subject current predecessor.
  -- Do not publish a new-day receipt that silently loses an old-day scope.
  if new.previous_id is not null and not exists(select 1 from private.attendance_v2_visit_duty_declarations p
    where p.declaration_id=new.previous_id and
      (p.organization_id,p.employer_id,p.office_id,p.worker_id,p.work_date,p.mode_version)
      =(new.organization_id,new.employer_id,new.office_id,new.worker_id,new.work_date,new.mode_version)) then
    raise exception using errcode='23514', message='attendance change source scope mismatch';
  end if;
  perform private.attendance_v2_capture_actual_change('visit-declaration',new.revision::text,
    new.organization_id,new.employer_id,new.office_id,new.worker_id,new.work_date,new.mode_version);
  return new;
end $$;

create function private.attendance_v2_capture_visit_review()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare d record;
begin
  select x.organization_id,x.employer_id,x.office_id,x.worker_id,x.work_date,x.mode_version
    into strict d from private.attendance_v2_visit_duty_declarations x where x.declaration_id=new.declaration_id;
  if new.organization_id is distinct from d.organization_id then
    raise exception using errcode='23514', message='attendance change source scope mismatch';
  end if;
  perform private.attendance_v2_capture_actual_change('visit-review',new.revision::text,
    d.organization_id,d.employer_id,d.office_id,d.worker_id,d.work_date,d.mode_version);
  return new;
end $$;

revoke all on function private.attendance_v2_capture_actual_change(text,text,uuid,uuid,uuid,uuid,date,bigint),
  private.attendance_v2_capture_manual_initial(),private.attendance_v2_capture_manual_initial_review(),
  private.attendance_v2_capture_manual_revision(),private.attendance_v2_capture_nonwork_confirmation(),
  private.attendance_v2_capture_nonwork_withdrawal(),private.attendance_v2_capture_visit_declaration(),
  private.attendance_v2_capture_visit_review() from public,anon,authenticated,service_role,mcp_import;

create trigger attendance_v2_capture_actual_change after insert
  on private.attendance_v2_manual_initial_submissions for each row execute function private.attendance_v2_capture_manual_initial();
create trigger attendance_v2_capture_actual_change after insert
  on private.attendance_v2_manual_initial_reviews for each row execute function private.attendance_v2_capture_manual_initial_review();
create trigger attendance_v2_capture_actual_change after insert
  on private.attendance_v2_manual_revision_events for each row execute function private.attendance_v2_capture_manual_revision();
create trigger attendance_v2_capture_actual_change after insert
  on private.attendance_v2_nonwork_confirmations for each row execute function private.attendance_v2_capture_nonwork_confirmation();
create trigger attendance_v2_capture_actual_change after insert
  on private.attendance_v2_nonwork_withdrawals for each row execute function private.attendance_v2_capture_nonwork_withdrawal();
create trigger attendance_v2_capture_actual_change after insert
  on private.attendance_v2_visit_duty_declarations for each row execute function private.attendance_v2_capture_visit_declaration();
create trigger attendance_v2_capture_actual_change after insert
  on private.attendance_v2_visit_duty_reviews for each row execute function private.attendance_v2_capture_visit_review();
