-- #301/#573 integrated wave. 54002 and 54003 must both be present.
-- The old protected paths continue to use their original evidence
-- validation. Share one nonblocking per-evidence transaction guard across
-- the two new custody families so neither can reprovision the other's
-- original even in separate employers or sessions.
create or replace function private.attendance_v2_guard_external_payroll_material()
returns trigger language plpgsql volatile security invoker set search_path='' as $$
declare k uuid;
begin
 if tg_table_name='attendance_v2_ordinary_payroll_setup_sources' then
  if new.source_key !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return new;end if;
  k:=new.source_key::uuid;
 else k:=new.evidence_id;end if;
 if k is null then raise check_violation;end if;
 if not pg_try_advisory_xact_lock(hashtextextended('external-payroll-evidence:'||k::text,0))
 then raise check_violation;end if;
 if tg_table_name='attendance_v2_external_payroll_materials' then
  if not private.attendance_v2_verification_evidence_distinct(array[k])
   or exists(select 1 from private.attendance_v2_payroll_verification_materials m where m.evidence_id=k)
   or exists(select 1 from private.attendance_v2_multirate_materials m where m.evidence_id=k)
  then raise check_violation;end if;
 elsif tg_table_name='attendance_v2_multirate_materials' then
  if not private.attendance_v2_verification_evidence_distinct(array[k])
   or exists(select 1 from private.attendance_v2_payroll_verification_materials m where m.evidence_id=k)
   or exists(select 1 from private.attendance_v2_external_payroll_materials m where m.evidence_id=k)
  then raise check_violation;end if;
 elsif exists(select 1 from private.attendance_v2_external_payroll_materials m where m.evidence_id=k)
  or exists(select 1 from private.attendance_v2_multirate_materials m where m.evidence_id=k)
 then raise check_violation;end if;
 return new;
end $$;
revoke all on function private.attendance_v2_guard_external_payroll_material() from public,anon,authenticated,service_role,mcp_import;
create trigger prevent_external_payroll_material_reuse before insert on private.attendance_v2_multirate_materials
 for each row execute function private.attendance_v2_guard_external_payroll_material();
