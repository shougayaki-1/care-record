-- #296 / #281 §11 Q33–35. Explicit individual JST-day evidence, not a
-- calculation or a schedule-derived default. Nothing is seeded or enabled.
create table private.attendance_v2_holiday_calendar_proposals (
  proposal_id uuid primary key default gen_random_uuid(),
  review_id uuid not null unique default gen_random_uuid(),
  organization_id uuid not null,
  employer_id uuid not null references private.attendance_v2_identity_employers(employer_id),
  worker_id uuid not null,
  worker_person_id uuid not null references private.attendance_v2_identity_people(person_id),
  office_id uuid not null,
  employment_version bigint not null references private.attendance_v2_identity_revisions(version),
  assignment_version bigint not null references private.attendance_v2_identity_revisions(version),
  binding_version bigint not null references private.attendance_v2_privilege_bindings(version),
  mode_version bigint not null,
  period_from date not null,
  period_until date not null check (period_until-period_from between 1 and 366),
  proposer_grant_version bigint not null references private.attendance_v2_privilege_events(version),
  proposer_actor_id uuid not null,
  proposer_person_id uuid not null check (proposer_person_id<>worker_person_id),
  -- Each previous head is pinned, even when a range overlaps another range.
  -- The canonical input and independently verified source are immutable.
  previous_heads jsonb not null,
  rule_snapshot jsonb not null,
  days jsonb not null,
  adjustments jsonb not null,
  reason text not null check (length(btrim(reason)) between 1 and 500 and reason=btrim(reason) and reason !~ '[[:cntrl:]]'),
  registered_at timestamptz not null,
  expires_at timestamptz not null check (expires_at>registered_at and expires_at<=registered_at+interval '30 minutes'),
  foreign key(employer_id,worker_id) references private.attendance_v2_identity_staff(employer_id,staff_id),
  check (period_from>=date '1000-01-01' and period_until<=date '9999-12-31')
);
create index attendance_v2_holiday_proposals_subject
  on private.attendance_v2_holiday_calendar_proposals(employer_id,worker_id,period_from,period_until,registered_at desc);
create table private.attendance_v2_holiday_calendar_versions (
  version bigint generated always as identity(minvalue 1 maxvalue 9007199254740991 no cycle) primary key,
  proposal_id uuid not null unique references private.attendance_v2_holiday_calendar_proposals(proposal_id),
  confirmer_grant_version bigint not null references private.attendance_v2_privilege_events(version),
  confirmer_actor_id uuid not null,
  confirmer_person_id uuid not null references private.attendance_v2_identity_people(person_id),
  confirmed_at timestamptz not null
);
-- Day rows are indexed append-only evidence, allowing bounded current-head
-- lookups without rewriting any older calendar or dependent calculation.
create table private.attendance_v2_holiday_calendar_days (
  employer_id uuid not null,
  worker_id uuid not null,
  day date not null,
  version bigint not null references private.attendance_v2_holiday_calendar_versions(version),
  evidence jsonb not null,
  primary key(employer_id,worker_id,day,version),
  foreign key(employer_id,worker_id) references private.attendance_v2_identity_staff(employer_id,staff_id)
);
alter table private.attendance_v2_holiday_calendar_proposals enable row level security;
alter table private.attendance_v2_holiday_calendar_proposals force row level security;
alter table private.attendance_v2_holiday_calendar_versions enable row level security;
alter table private.attendance_v2_holiday_calendar_versions force row level security;
alter table private.attendance_v2_holiday_calendar_days enable row level security;
alter table private.attendance_v2_holiday_calendar_days force row level security;
revoke all on private.attendance_v2_holiday_calendar_proposals,private.attendance_v2_holiday_calendar_versions,
  private.attendance_v2_holiday_calendar_days from public,anon,authenticated,service_role,mcp_import;
revoke all on sequence private.attendance_v2_holiday_calendar_versions_version_seq from public,anon,authenticated,service_role,mcp_import;
create trigger attendance_v2_holiday_proposals_immutable before update or delete or truncate
  on private.attendance_v2_holiday_calendar_proposals for each statement execute function private.attendance_v2_privilege_immutable();
create trigger attendance_v2_holiday_versions_immutable before update or delete or truncate
  on private.attendance_v2_holiday_calendar_versions for each statement execute function private.attendance_v2_privilege_immutable();
create trigger attendance_v2_holiday_days_immutable before update or delete or truncate
  on private.attendance_v2_holiday_calendar_days for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_holiday_range_valid(p_from date,p_until date)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
begin
  if p_from is null or p_until is null or not isfinite(p_from) or not isfinite(p_until)
    or p_from not between date '1000-01-01' and date '9999-12-30'
    or p_until not between date '1000-01-02' and date '9999-12-31' then return false; end if;
  return p_until-p_from between 1 and 366;
end $$;

-- No missing-day defaults, names, automatic holiday guesses or caller
-- supplied "approved" fields. All tags are independent explicit booleans.
create function private.attendance_v2_holiday_days_valid(p_from date,p_until date,p_days jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare row jsonb; n int; d date;
begin
  if not private.attendance_v2_holiday_range_valid(p_from,p_until)
    or jsonb_typeof(p_days) is distinct from 'array' or octet_length(p_days::text)>400000 then return false; end if;
  n:=jsonb_array_length(p_days);
  if n<>p_until-p_from then return false; end if;
  for row,d in select x.v,p_from+(x.i-1)::int from jsonb_array_elements(p_days) with ordinality x(v,i) loop
    if jsonb_typeof(row) is distinct from 'object' then return false; end if;
    if not(row ?& array['day','basis','evidenceRef','statutoryHoliday','scheduledHoliday','publicHoliday','officeHoliday','specialPremiumDay'])
      or (select count(*) from jsonb_object_keys(row))<>8
      or row->>'day' is distinct from to_char(d,'YYYY-MM-DD')
      or jsonb_typeof(row->'day') is distinct from 'string'
      or jsonb_typeof(row->'basis') is distinct from 'string' or row->>'basis' not in ('fixed_weekday','shift_designation','rule_designation')
      or jsonb_typeof(row->'evidenceRef') is distinct from 'string'
      or length(row->>'evidenceRef') not between 1 and 120
      or btrim(row->>'evidenceRef')<>row->>'evidenceRef' or row->>'evidenceRef'~'[[:cntrl:]]'
      or jsonb_typeof(row->'statutoryHoliday') is distinct from 'boolean'
      or jsonb_typeof(row->'scheduledHoliday') is distinct from 'boolean'
      or jsonb_typeof(row->'publicHoliday') is distinct from 'boolean'
      or jsonb_typeof(row->'officeHoliday') is distinct from 'boolean'
      or jsonb_typeof(row->'specialPremiumDay') is distinct from 'boolean'
    then return false; end if;
  end loop;
  return true;
end $$;

-- Both dates must appear in the same proposed period and cannot be reused
-- by a second adjustment. The writer independently proves actual order.
create function private.attendance_v2_holiday_adjustments_valid(p_days jsonb,p_adjustments jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $$
declare row jsonb; orig jsonb; repl jsonb; used_dates text[]:='{}'; used_evidence text[]:='{}';
begin
  if jsonb_typeof(p_adjustments) is distinct from 'array' or octet_length(p_adjustments::text)>100000 then return false; end if;
  if jsonb_array_length(p_adjustments)>183 then return false; end if;
  for row in select x.v from jsonb_array_elements(p_adjustments) x(v) loop
    if jsonb_typeof(row) is distinct from 'object' then return false; end if;
    if not(row ?& array['kind','originalDay','replacementDay','evidenceRef'])
      or (select count(*) from jsonb_object_keys(row))<>4
      or jsonb_typeof(row->'kind') is distinct from 'string' or row->>'kind' not in ('predesignated_substitute','retroactive_rest')
      or jsonb_typeof(row->'originalDay') is distinct from 'string'
      or jsonb_typeof(row->'replacementDay') is distinct from 'string'
      or row->>'originalDay'=row->>'replacementDay'
      or jsonb_typeof(row->'evidenceRef') is distinct from 'string' or length(row->>'evidenceRef') not between 1 and 120
      or btrim(row->>'evidenceRef')<>row->>'evidenceRef' or row->>'evidenceRef'~'[[:cntrl:]]'
      or row->>'originalDay'=any(used_dates) or row->>'replacementDay'=any(used_dates)
      or row->>'evidenceRef'=any(used_evidence) then return false; end if;
    select x.v into orig from jsonb_array_elements(p_days) x(v) where x.v->>'day'=row->>'originalDay';
    select x.v into repl from jsonb_array_elements(p_days) x(v) where x.v->>'day'=row->>'replacementDay';
    if orig is null or repl is null then return false; end if;
    if row->>'kind'='predesignated_substitute' and
      (orig->'statutoryHoliday' is distinct from 'true'::jsonb or repl->'statutoryHoliday' is distinct from 'false'::jsonb
      or repl->'scheduledHoliday' is distinct from 'false'::jsonb) then return false; end if;
    if row->>'kind'='retroactive_rest' and (orig->'statutoryHoliday' is distinct from 'true'::jsonb
      or row->>'replacementDay'<=row->>'originalDay') then return false; end if;
    used_dates:=used_dates||array[row->>'originalDay',row->>'replacementDay'];
    used_evidence:=used_evidence||(row->>'evidenceRef');
  end loop;
  return true;
end $$;
revoke all on function private.attendance_v2_holiday_range_valid(date,date),
  private.attendance_v2_holiday_days_valid(date,date,jsonb),private.attendance_v2_holiday_adjustments_valid(jsonb,jsonb)
  from public,anon,authenticated,service_role,mcp_import;
