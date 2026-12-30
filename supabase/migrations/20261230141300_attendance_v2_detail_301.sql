-- Explicit employee-facing source references for a single approved packet.
-- Keep source IDs private. Only the unique released sequence and day are visible.
create table private.attendance_v2_gross_sources (
 ticket uuid not null references private.attendance_v2_workflow_cases(ticket),
 fact_id uuid not null, category text not null check(category in ('visit','night')),
 occurrence integer not null check(occurrence between 1 and 1000),
 work_date date not null check(isfinite(work_date)),
 primary key(ticket,fact_id),unique(ticket,category,occurrence)
);
alter table private.attendance_v2_gross_sources enable row level security;
alter table private.attendance_v2_gross_sources force row level security;
revoke all on private.attendance_v2_gross_sources from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_gross_sources before update or delete or truncate on private.attendance_v2_gross_sources
 for each statement execute function private.attendance_v2_privilege_immutable();

create table private.attendance_v2_pay_visibility (
 ticket uuid primary key references private.attendance_v2_workflow_cases(ticket),
 close_revision uuid not null, rate_revision uuid not null, disclosure_id uuid not null unique,
 close_number integer not null check(close_number>0), rate_number integer not null check(rate_number>0)
);
alter table private.attendance_v2_pay_visibility enable row level security;
alter table private.attendance_v2_pay_visibility force row level security;
revoke all on private.attendance_v2_pay_visibility from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_pay_visibility before update or delete or truncate on private.attendance_v2_pay_visibility
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_release_gross_sources()
returns trigger language plpgsql security invoker set search_path='' as $$
declare c private.attendance_v2_workflow_cases%rowtype; rule private.attendance_v2_pay_visibility%rowtype;
 packet jsonb; visits uuid[]; nights uuid[];
begin
 select * into c from private.attendance_v2_workflow_cases where source_version=new.source_version;
 if not found then return new;end if;
 select * into strict rule from private.attendance_v2_pay_visibility
 where ticket=c.ticket and close_revision=new.close_revision and rate_revision=new.rate_revision;
 select coalesce(array_agg(fact_id order by occurrence) filter(where category='visit'),'{}'::uuid[]),
        coalesce(array_agg(fact_id order by occurrence) filter(where category='night'),'{}'::uuid[]),
        coalesce(jsonb_agg(jsonb_build_object('category',category,'day',work_date,'no',occurrence) order by category,occurrence),'[]'::jsonb)
 into visits,nights,packet from private.attendance_v2_gross_sources where ticket=c.ticket;
 if visits is distinct from new.visits or nights is distinct from new.nights then raise exception 'incomplete evidence';end if;
 insert into private.attendance_v2_workflow_evidence values(c.ticket,rule.disclosure_id,
  jsonb_build_object('close',rule.close_number,'rate',rule.rate_number,'records',packet));
 return new;
end$$;
revoke all on function private.attendance_v2_release_gross_sources() from public,anon,authenticated,service_role,mcp_import;
create trigger release_gross_sources after insert on private.attendance_v2_gross_lines_sources
 for each row execute function private.attendance_v2_release_gross_sources();
