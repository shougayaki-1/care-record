-- #290 Attested inputs only, not a payroll, shift or billing write.
create table private.attendance_v2_visit_comparison_sources (
 source_version uuid primary key references private.attendance_v2_comparison_intakes(source_version),
 provision_revision uuid not null, claim_revision uuid not null, burden_confirmation uuid not null, ancillary_revision uuid not null,
 provided integer not null check(provided between 1 and 86400), billed integer not null check(billed>=0),
 confirmed_burden integer not null check(confirmed_burden>=0), ancillary integer not null check(ancillary>=0),
 check(provided=billed+confirmed_burden and provided+ancillary<=86400), unique(provision_revision,claim_revision,burden_confirmation,ancillary_revision)
);
alter table private.attendance_v2_visit_comparison_sources enable row level security;
alter table private.attendance_v2_visit_comparison_sources force row level security;
revoke all on private.attendance_v2_visit_comparison_sources from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_visit_comparison_sources before update or delete or truncate on private.attendance_v2_visit_comparison_sources
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_project_visit_comparison()
returns trigger language plpgsql security invoker set search_path='' as $$

begin

 perform private.attendance_v2_release_projection(new.source_version,'visit_comparison',array[new.provided,new.billed,new.confirmed_burden,new.ancillary,new.provided+new.ancillary]::bigint[]);
 return new;
end$$;
revoke all on function private.attendance_v2_project_visit_comparison() from public,anon,authenticated,service_role,mcp_import;
create trigger project_visit_comparison after insert on private.attendance_v2_visit_comparison_sources
 for each row execute function private.attendance_v2_project_visit_comparison();
-- Route once for review. No change to the approved provision or the billing ledger.
create table private.attendance_v2_extension_review_queue (
 decision_id uuid primary key references private.attendance_v2_extension_proposals(decision_id),
 destination text not null check(destination in ('ancillary','correction','clarification')),
 recorded_at timestamptz not null default clock_timestamp()
);
alter table private.attendance_v2_extension_review_queue enable row level security;
alter table private.attendance_v2_extension_review_queue force row level security;
revoke all on private.attendance_v2_extension_review_queue from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_extension_review_queue before update or delete or truncate on private.attendance_v2_extension_review_queue
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_route_extension()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
 insert into private.attendance_v2_extension_review_queue(decision_id,destination)
 values(new.decision_id,case new.reason when 'ancillary_work' then 'ancillary'
  when 'service_extension_or_error' then 'correction' else 'clarification' end);
 return new;
end$$;
revoke all on function private.attendance_v2_route_extension() from public,anon,authenticated,service_role,mcp_import;
create trigger route_extension after insert on private.attendance_v2_extension_proposals
 for each row execute function private.attendance_v2_route_extension();
