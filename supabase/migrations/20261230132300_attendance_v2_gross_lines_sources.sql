-- #301 Attested inputs only, not a payroll, shift or billing write.
create table private.attendance_v2_gross_lines_sources (
 source_version uuid primary key references private.attendance_v2_comparison_intakes(source_version),
 close_revision uuid not null unique, rate_revision uuid not null,
 base_yen bigint not null, qualification_yen bigint not null, visits uuid[] not null, visit_rate bigint not null,
 overtime_seconds bigint not null, hour_rate bigint not null, nights uuid[] not null, night_rate bigint not null,
 travel_yen bigint not null, check(least(base_yen,qualification_yen,visit_rate,overtime_seconds,hour_rate,night_rate,travel_yen)>=0),
 check(mod(overtime_seconds::numeric*hour_rate,3600)=0)
);
alter table private.attendance_v2_gross_lines_sources enable row level security;
alter table private.attendance_v2_gross_lines_sources force row level security;
revoke all on private.attendance_v2_gross_lines_sources from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_gross_lines_sources before update or delete or truncate on private.attendance_v2_gross_lines_sources
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_project_gross_lines()
returns trigger language plpgsql security invoker set search_path='' as $$
declare visit_pay bigint; overtime_pay bigint; night_pay bigint;
begin
 if (select count(distinct id) from unnest(new.visits||new.nights) id)<>cardinality(new.visits)+cardinality(new.nights)
  then raise exception 'duplicate or incomplete evidence';end if;
 visit_pay:=cardinality(new.visits)*new.visit_rate;
 night_pay:=cardinality(new.nights)*new.night_rate;
 overtime_pay:=(new.overtime_seconds::numeric*new.hour_rate/3600)::bigint;
 perform private.attendance_v2_release_projection(new.source_version,'gross_lines',array[new.base_yen,new.qualification_yen,cardinality(new.visits),new.visit_rate,visit_pay,new.overtime_seconds,
    new.hour_rate,overtime_pay,cardinality(new.nights),new.night_rate,night_pay,new.travel_yen,
    new.base_yen+new.qualification_yen+visit_pay+overtime_pay+night_pay+new.travel_yen]::bigint[]);
 return new;
end$$;
revoke all on function private.attendance_v2_project_gross_lines() from public,anon,authenticated,service_role,mcp_import;
create trigger project_gross_lines after insert on private.attendance_v2_gross_lines_sources
 for each row execute function private.attendance_v2_project_gross_lines();
