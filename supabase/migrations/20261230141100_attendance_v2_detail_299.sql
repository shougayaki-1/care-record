create table private.attendance_v2_leave_lots (
 ticket uuid primary key references private.attendance_v2_workflow_cases(ticket),
 grant_revision uuid not null, disclosure_id uuid not null unique,
 leave_kind text not null check(leave_kind in ('statutory','custom')),
 carried integer not null check(carried>=0), granted integer not null check(granted>=0),
 consumed integer not null check(consumed>=0), valid_from date not null, expires date not null,
 obligation_due date, check(isfinite(valid_from) and isfinite(expires) and expires>valid_from),
 check(obligation_due is null or isfinite(obligation_due))
);
alter table private.attendance_v2_leave_lots enable row level security;
alter table private.attendance_v2_leave_lots force row level security;
revoke all on private.attendance_v2_leave_lots from public,anon,authenticated,service_role,mcp_import;
create trigger immutable_leave_lots before update or delete or truncate on private.attendance_v2_leave_lots
 for each statement execute function private.attendance_v2_privilege_immutable();

create function private.attendance_v2_release_leave_basis()
returns trigger language plpgsql security invoker set search_path='' as $$
declare c private.attendance_v2_workflow_cases%rowtype; r private.attendance_v2_leave_lots%rowtype;
begin
 select * into c from private.attendance_v2_workflow_cases where source_version=new.source_version;
 if not found then return new;end if;
 select * into strict r from private.attendance_v2_leave_lots where ticket=c.ticket and grant_revision=new.grant_revision
  and valid_from<=c.effective_day and c.effective_day<expires
  and carried+granted-consumed=new.prior_half_days and carried+granted-consumed>=2;
 insert into private.attendance_v2_workflow_evidence values(c.ticket,r.disclosure_id,
  jsonb_build_object('kind',r.leave_kind,'carried',r.carried,'granted',r.granted,'consumed',r.consumed,
   'validFrom',r.valid_from,'expires',r.expires,'due',r.obligation_due));
 return new;
end$$;
revoke all on function private.attendance_v2_release_leave_basis() from public,anon,authenticated,service_role,mcp_import;
create trigger release_leave_basis after insert on private.attendance_v2_leave_effect_sources
 for each row execute function private.attendance_v2_release_leave_basis();
